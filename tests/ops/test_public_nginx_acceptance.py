"""固定已有 Nginx 镜像和临时 CA 上的 HTTP/TLS 独立验收，不访问 ACME。"""

import gzip
import os
import secrets
import ssl
import subprocess
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from ops.deploy.deployment_state import DeploymentError, canonical, write_new
from ops.deploy.nginx_activation import local_site_config
from ops.deploy.public_activation import PublicNginx, load_public_mode
from ops.deploy.public_site import bootstrap_config, content_hash
from ops.deploy.release_transaction import ReleaseTransaction
from ops.deploy.release_retirement import initialize_retirements
from ops.deploy.renew_public_certificate import renew
from test_release_nginx_acceptance import IMAGE, free_port
from test_release_transaction import ReleaseFixture


def command(arguments):
    result = subprocess.run(arguments, capture_output=True, timeout=30,
                            env={"PATH": "/usr/bin:/bin", "LANG": "C"})
    if result.returncode:
        raise AssertionError(result.stderr.decode()[:2000])
    return result


def test_certificate(root, *, name="good", domains="DNS:axialmuse.com,DNS:www.axialmuse.com", days="2"):
    lineage = root / name
    lineage.mkdir(mode=0o700)
    ca, ca_key = root / "ca.pem", root / "ca.key"
    if not ca.exists():
        command(["/usr/bin/openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256",
                 "-nodes", "-keyout", str(ca_key), "-out", str(ca), "-days", "2",
                 "-subj", "/CN=Axial local fixture CA", "-addext", "basicConstraints=critical,CA:TRUE"])
    csr = lineage / "request.csr"
    command(["/usr/bin/openssl", "req", "-new", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256",
             "-nodes", "-keyout", str(lineage / "privkey.pem"), "-out", str(csr), "-subj", "/CN=axialmuse.com"])
    extension = lineage / "extensions.cnf"
    write_new(extension, (f"subjectAltName={domains}\nextendedKeyUsage=serverAuth\n"
                          "basicConstraints=critical,CA:FALSE\n").encode(), 0o644)
    command(["/usr/bin/openssl", "x509", "-req", "-in", str(csr), "-CA", str(ca), "-CAkey", str(ca_key),
             "-CAcreateserial", "-days", days, "-out", str(lineage / "fullchain.pem"), "-extfile", str(extension)])
    return lineage, ca


class PublicFixture:
    def __init__(self, root):
        self.root = Path(root)
        self.root.chmod(0o755)
        self.fixture = ReleaseFixture(root)
        self.sha = "a" * 40
        body = b"<!doctype html><html><head><script>abc</script></head><body>" + b"fixture " * 100 + b"</body></html>"
        stage, identity = self.fixture.stage(self.sha, payload_index=body)
        self.fixture.approve(identity)
        self.fixture.engine.execute(identity=identity, stage=stage)
        with self.fixture.state.locked():
            initialize_retirements(self.fixture.state)
        self.lineage, ca = test_certificate(self.root)
        ports = set()
        while len(ports) < 5:
            ports.add(free_port())
        local, http, https, candidate_http, candidate_https = sorted(ports)
        self.base = ["/usr/bin/docker", "--host", "unix:///var/run/docker.sock"]
        self.name = "axial-39-" + secrets.token_hex(8)
        self.conf_d = self.root / "conf.d"
        self.conf_d.mkdir(mode=0o755)
        webroot = self.root / "acme-webroot"
        (webroot / ".well-known/acme-challenge").mkdir(parents=True, mode=0o755)
        for path in (webroot, webroot / ".well-known", webroot / ".well-known/acme-challenge"):
            path.chmod(0o755)
        write_new(webroot / ".well-known/acme-challenge/test-token", b"fixture-token\n", 0o644)
        config, pid = self.root / "nginx.conf", self.root / "nginx.pid"
        write_new(config, (
            f"worker_processes 1; pid {pid}; error_log stderr crit;\n"
            f"events {{ worker_connections 128; }}\nhttp {{ access_log off; include {self.root}/mime.types;\n"
            + "".join(f"{kind}_temp_path {self.root}/{kind};\n" for kind in
                      ("client_body", "proxy", "fastcgi", "uwsgi", "scgi"))
            + f"include {self.conf_d}/*.conf;\n}}\n"
        ).encode(), 0o644)
        self.nginx_command = ["/usr/sbin/nginx", "-p", str(self.root), "-c", str(config)]
        def run(args):
            if args[0] == "/usr/bin/openssl":
                result = subprocess.run(args, capture_output=True, timeout=30)
                if result.returncode:
                    raise DeploymentError("TEST_CERTIFICATE_REJECTED")
            else:
                command(self.base + ["exec", self.name] + args)
        def process_reader(path):
            result = subprocess.run(self.base + ["exec", self.name, "cat", path], capture_output=True, timeout=10)
            if result.returncode:
                if b"No such file or directory" in result.stderr:
                    raise FileNotFoundError(path)
                raise AssertionError("fixture process read failed")
            return result.stdout
        self.adapter = PublicNginx(
            self.fixture.store, mode={"schema": 1, "hsts": False},
            public_configuration=self.conf_d / "public.conf", webroot=webroot, lineage=self.lineage,
            http_port=http, https_port=https, candidate_http=candidate_http, candidate_https=candidate_https,
            tls_context=ssl.create_default_context(cafile=ca), ca_file=ca, run=run,
            public_address="127.0.0.1",
            active_port=local, candidate_port=free_port(), active_config=config, active_pid=pid,
            site_configuration=self.conf_d / "local.conf", process_reader=process_reader,
            capture_command=lambda args, **_limits: command(self.base + ["exec", self.name] + args),
            reload_command=self.nginx_command + ["-s", "reload"],
        )
        write_new(self.adapter.site_configuration, local_site_config(self.fixture.site, local), 0o644)
        write_new(self.adapter.public_configuration, self.adapter.render(self.sha), 0o644)

    def start(self):
        command(self.base + ["run", "--detach", "--pull", "never", "--name", self.name,
                             "--network", "host", "--read-only", "--cap-drop", "ALL", "--pids-limit", "64",
                             "--user", f"{os.getuid()}:{os.getgid()}", "--volume", f"{self.root}:{self.root}",
                             "--entrypoint", "/bin/sh", IMAGE, "-c", "exec sleep 600"])
        write_new(self.root / "mime.types", command(self.base + ["exec", self.name, "cat", "/etc/nginx/mime.types"]).stdout, 0o644)
        self.adapter.run(self.nginx_command + ["-t"])
        self.adapter.run(self.nginx_command)

    def reload_and_wait(self):
        master = int(self.adapter.active_pid.read_text())
        identity = self.adapter.process_identity(master)
        previous = self.adapter.workers(master)
        if identity is None or not previous or any(start is None for start in previous.values()):
            raise AssertionError("fixture Nginx process identity unavailable")
        self.adapter.run(self.nginx_command + ["-s", "reload"])
        # 单次响应可能来自新 worker，而旧 worker 仍在处理后续请求。
        self.adapter.wait_old_workers(master, identity, previous)

    def stop(self):
        command(self.base + ["rm", "--force", self.name])


@unittest.skipUnless(os.environ.get("AXIALMUSE_NGINX_ACCEPTANCE") == "1", "需显式启用本机 Docker 验收")
class PublicRealNginxTests(unittest.TestCase):
    def test_security_probe_waits_for_stopped_old_worker(self):
        with tempfile.TemporaryDirectory(prefix="axial-header-reload-") as directory:
            fixture = PublicFixture(directory)
            old_pid = None
            stopped = False
            worker = None
            errors = []
            finished = threading.Event()
            try:
                fixture.start()
                adapter = fixture.adapter
                adapter.mode = {"schema": 2, "hstsMaxAge": 300}
                write_new(fixture.fixture.state.root / "public-site.json", canonical(adapter.mode))
                adapter.activate(fixture.sha)
                master = int(adapter.active_pid.read_text())
                previous = adapter.workers(master)
                self.assertEqual(len(previous), 1)
                old_pid, identity = next(iter(previous.items()))
                self.assertIsNotNone(identity)
                signal = fixture.base + ["exec", fixture.name, "/bin/sh", "-c", 'kill -"$1" "$2"', "signal"]
                command(signal + ["STOP", str(old_pid)])
                stopped = True
                clean = adapter.public_configuration.read_bytes()
                bad = clean.replace(b"max-age=300", b"max-age=15552000")
                self.assertNotEqual(clean, bad)
                adapter.public_configuration.write_bytes(bad)

                def reload():
                    try:
                        fixture.reload_and_wait()
                    except Exception as error:
                        errors.append(error)
                    finally:
                        finished.set()

                worker = threading.Thread(target=reload, daemon=True)
                worker.start()
                deadline = time.monotonic() + 15
                while True:
                    current = adapter.workers(master)
                    if any(pid != old_pid and start is not None for pid, start in current.items()):
                        break
                    self.assertFalse(finished.is_set(), errors)
                    self.assertLess(time.monotonic(), deadline)
                    time.sleep(0.03)
                self.assertFalse(finished.is_set(), "旧 worker 未退出时重载不可完成")
                self.assertEqual(adapter.process_identity(old_pid), identity)
                _, headers, _ = adapter.public_request(adapter.https_port, "www.axialmuse.com", "/", tls=True)
                self.assertEqual([v for k, v in headers if k.lower() == "strict-transport-security"],
                                 ["max-age=15552000"])
                command(signal + ["CONT", str(old_pid)])
                stopped = False
                worker.join(15)
                self.assertTrue(finished.is_set())
                self.assertEqual(errors, [])
                self.assertIsNone(adapter.process_identity(old_pid))
                with self.assertRaisesRegex(DeploymentError, "PUBLIC_HSTS"):
                    adapter.public_smoke(fixture.sha)
            finally:
                if stopped:
                    subprocess.run(signal + ["CONT", str(old_pid)], capture_output=True, timeout=10)
                if worker is not None:
                    worker.join(15)
                fixture.stop()

    def test_trial_hsts_survives_deploy_rollback_and_renew_then_disables(self):
        with tempfile.TemporaryDirectory(prefix="axial-hsts-nginx-") as directory:
            fixture = PublicFixture(directory)
            try:
                fixture.start()
                adapter, store = fixture.adapter, fixture.fixture.store
                mode_path = fixture.fixture.state.root / "public-site.json"
                write_new(mode_path, canonical({"schema": 1, "hsts": False}))
                before = fixture.fixture.state.read_ledger()[0]
                adapter.public_smoke(fixture.sha)
                old_config = adapter.public_configuration.read_bytes()
                adapter.mode = {"schema": 2, "hstsMaxAge": 300}
                # 隔离候选可先验证；活动 mode/config 不一致时续期必须拒绝。
                with adapter.public_candidate(fixture.sha):
                    pass
                self.assertEqual(adapter.public_configuration.read_bytes(), old_config)
                with self.assertRaisesRegex(DeploymentError, "PUBLIC_CONFIG_DRIFT"):
                    renew(store, adapter)
                mode_path.write_bytes(canonical(adapter.mode))
                self.assertEqual(load_public_mode(fixture.fixture.state), adapter.mode)
                adapter.activate(fixture.sha)
                def request(host, path, tls=True):
                    port = adapter.https_port if tls else adapter.http_port
                    return adapter.public_request(port, host, path, tls=tls)
                for host in ("axialmuse.com", "www.axialmuse.com"):
                    for path in ("/", "/does-not-exist/"):
                        for tls in (False, True):
                            hsts = [v for k, v in request(host, path, tls)[1]
                                    if k.lower() == "strict-transport-security"]
                            self.assertEqual(hsts, ["max-age=300"] if tls else [])
                engine = ReleaseTransaction(store, adapter)
                stage, identity = fixture.fixture.stage("d" * 40, payload_index=b"TRIAL RELEASE")
                engine.execute(identity=identity, stage=stage)
                self.assertTrue((fixture.fixture.state.root / "nginx-generation.json").is_file())
                self.assertIn(("Strict-Transport-Security", "max-age=300"), request("www.axialmuse.com", "/")[1])
                engine.execute(rollback_sha=fixture.sha)
                renew(store, adapter)
                self.assertEqual(mode_path.read_bytes(), canonical({"schema": 2, "hstsMaxAge": 300}))
                adapter.public_smoke(fixture.sha)
                self.assertEqual(fixture.fixture.state.read_ledger()[0], before)
                # 错误地恢复旧半年头必须被真正 TLS 响应探针识别。
                clean = adapter.public_configuration.read_bytes()
                adapter.public_configuration.write_bytes(clean.replace(b"max-age=300", b"max-age=15552000"))
                fixture.reload_and_wait()
                self.assertEqual([v for k, v in request("www.axialmuse.com", "/")[1]
                                  if k.lower() == "strict-transport-security"], ["max-age=15552000"])
                with self.assertRaisesRegex(DeploymentError, "PUBLIC_HSTS"):
                    adapter.public_smoke(fixture.sha)
                adapter.public_configuration.write_bytes(clean)
                adapter.activate(fixture.sha)
                adapter.mode = {"schema": 2, "hstsMaxAge": 0}
                mode_path.write_bytes(canonical(adapter.mode))
                adapter.activate(fixture.sha)
                renew(store, adapter)
                self.assertFalse(any(k.lower() == "strict-transport-security"
                                     for k, _ in request("www.axialmuse.com", "/")[1]))
                self.assertEqual(store.current(), fixture.sha)
                self.assertEqual(fixture.fixture.state.read_ledger()[0], before)
            finally:
                fixture.stop()

    def test_tls_hosts_csp_cache_bootstrap_and_compatible_recovery(self):
        with tempfile.TemporaryDirectory(prefix="axial-public-nginx-") as directory:
            fixture = PublicFixture(directory)
            try:
                fixture.start()
                adapter, store = fixture.adapter, fixture.fixture.store
                adapter.validate(fixture.sha)
                adapter.public_smoke(fixture.sha)
                def request(path, **kwargs):
                    return adapter.public_request(adapter.https_port, "www.axialmuse.com", path, tls=True, **kwargs)
                code, headers, body = request("/", headers={"Accept-Encoding": "gzip"})
                self.assertEqual(code, 200)
                self.assertIn(("Content-Encoding", "gzip"), headers)
                self.assertIn(("Vary", "Accept-Encoding"), headers)
                self.assertIn(("Cache-Control", "no-cache"), headers)
                self.assertIn(b"fixture", gzip.decompress(body))
                code, headers, _ = request("/assets/app.js")
                self.assertEqual(code, 200)
                self.assertIn(("Content-Type", "application/javascript"), headers)
                self.assertIn(("Cache-Control", "public, max-age=3600"), headers)
                code, headers, body = request("/assets/app.js", headers={"Range": "bytes=0-3"})
                self.assertEqual((code, len(body)), (206, 4))
                code, headers, _ = request("/sitemap.xml")
                self.assertEqual(code, 200)
                self.assertIn(("Cache-Control", "public, max-age=300"), headers)
                before = fixture.fixture.state.read_ledger()[0]
                engine = ReleaseTransaction(store, adapter)
                stage, identity = fixture.fixture.stage("b" * 40, payload_index=b"<script>next</script>SECOND")
                engine.execute(identity=identity, stage=stage)
                csp = dict(request("/")[1])["Content-Security-Policy"]
                self.assertIn(content_hash("next"), csp)
                self.assertNotIn(content_hash("abc"), csp)
                engine.execute(rollback_sha=fixture.sha)
                self.assertIn(content_hash("abc"), dict(request("/")[1])["Content-Security-Policy"])
                self.assertEqual(fixture.fixture.state.read_ledger()[0], before)
                original = adapter.public_smoke
                def fail_new(sha, **kwargs):
                    if sha == "c" * 40 and not kwargs.get("candidate"):
                        raise DeploymentError("TEST_PUBLIC_SMOKE_FAILED")
                    original(sha, **kwargs)
                stage, identity = fixture.fixture.stage("c" * 40, payload_index=b"THIRD")
                with patch.object(adapter, "public_smoke", side_effect=fail_new):
                    with self.assertRaisesRegex(DeploymentError, "DEPLOY_RECOVERED"):
                        engine.execute(identity=identity, stage=stage)
                self.assertEqual(store.current(), fixture.sha)
                adapter.public_smoke(fixture.sha)
                generation = fixture.fixture.state.root / "nginx-generation.json"
                verified_generation = generation.read_bytes()
                def fail_active_smoke(sha, **kwargs):
                    if not kwargs.get("candidate"):
                        raise DeploymentError("TEST_PUBLIC_SMOKE_FAILED")
                    original(sha, **kwargs)
                with patch.object(adapter, "public_smoke", side_effect=fail_active_smoke):
                    with self.assertRaisesRegex(DeploymentError, "TEST_PUBLIC_SMOKE_FAILED"):
                        adapter.activate(fixture.sha)
                self.assertEqual(generation.read_bytes(), verified_generation)
                adapter.activate(fixture.sha)
                renew(store, adapter)
                wrong, _ = test_certificate(fixture.root, name="wrong", domains="DNS:wrong.invalid")
                old_lineage = adapter.lineage
                adapter.lineage = wrong
                with self.assertRaisesRegex(DeploymentError, "PUBLIC_CERTIFICATE_CHAIN"):
                    adapter.check_certificate()
                expired, _ = test_certificate(fixture.root, name="expired", days="-1")
                adapter.lineage = expired
                with self.assertRaisesRegex(DeploymentError, "PUBLIC_CERTIFICATE_CHAIN"):
                    adapter.check_certificate()
                adapter.lineage = old_lineage
                adapter.public_smoke(fixture.sha)
                # 定向 mutation：删除 CSP 必须让真实响应验收变红。
                clean = adapter.public_configuration.read_bytes()
                changed = b"\n".join(line for line in clean.split(b"\n") if b"add_header Content-Security-Policy" not in line)
                adapter.public_configuration.write_bytes(changed)
                fixture.reload_and_wait()
                self.assertNotIn("Content-Security-Policy", dict(request("/")[1]))
                with self.assertRaisesRegex(DeploymentError, "PUBLIC_SECURITY_HEADERS"):
                    adapter.public_smoke(fixture.sha)
                adapter.public_configuration.write_bytes(clean)
                adapter.activate(fixture.sha)
                # bootstrap 仅挑战可用，其他路径不提前提供站点。
                adapter.run(fixture.nginx_command + ["-s", "quit"])
                deadline = time.monotonic() + 10
                while fixture.adapter.active_pid.exists():
                    self.assertLess(time.monotonic(), deadline)
                    time.sleep(0.02)
                adapter.public_configuration.write_bytes(bootstrap_config(adapter.webroot, f"127.0.0.1:{adapter.http_port}"))
                adapter.run(fixture.nginx_command)
                self.assertEqual(adapter.public_request(adapter.http_port, "www.axialmuse.com", "/")[0], 503)
                for host in ("axialmuse.com", "www.axialmuse.com"):
                    self.assertEqual(adapter.public_request(adapter.http_port, host, "/.well-known/acme-challenge/test-token")[2], b"fixture-token\n")
                    self.assertEqual(adapter.public_request(adapter.http_port, host, "/.well-known/acme-challenge/nested/test-token")[0], 404)
                self.assertEqual(adapter.public_request(adapter.http_port, "unknown.invalid", "/.well-known/acme-challenge/test-token")[0], 421)
            finally:
                fixture.stop()


if __name__ == "__main__":
    unittest.main()
