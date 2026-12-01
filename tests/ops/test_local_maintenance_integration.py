"""退役→一致备份/日志→持久维护结果→原监测入口的最短组合。"""

import base64
import configparser
import contextlib
import io
import json
import os
import shutil
import subprocess
import tempfile
import time
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from ops.deploy.deployment_state import DeploymentError, digest, read_file, write_new
from ops.deploy.release_retirement import ReleaseRetirement, initialize_retirements
from ops.maintenance.installed import run_job
from ops.maintenance.ledger_backup import LedgerBackups
from ops.maintenance.local_state import LocalMaintenanceState, WeeklyBackupState
from ops.maintenance import installed, weekly_backup
from ops.maintenance.log_retention import LogArchiveRetention
from ops.monitor.bounded_process import ProcessOutputLimit
from ops.monitor.server_evidence import release_bundle
from ops.monitor import installed_snapshot
from ops.monitor import maintenance_runner, public_health, tat_transport
from test_artifact_verifier import default_rules, digest_public_routes
from test_public_health import Fixture as PublicFixture
from test_release_transaction import ReleaseFixture


class LocalMaintenanceIntegrationTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="axial-maintenance-chain-")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.fixture = f = ReleaseFixture(self.root)
        for sha, registered in (("a" * 40, False), ("b" * 40, True)):
            stage, identity = f.stage(sha, rules=default_rules() if registered else default_rules()[2:])
            f.approve(identity, registered=registered)
            f.engine.execute(stage=stage, identity=identity)
        with f.state.locked():
            initialize_retirements(f.state)
        retirement = ReleaseRetirement(f.store, lifecycle_lock=contextlib.nullcontext,
            reference_probe=lambda: {"schema": 1, "protected": ["b" * 40], "evidence": "e" * 64})
        retirement.execute(retirement.plan("a" * 40, "d" * 32))
        self.backups = LedgerBackups(f.state, self.root / "backups")
        self.backups.initialize()
        logs = self.root / "logs"
        logs.mkdir(mode=0o755)
        active = logs / "error.log"
        write_new(active, b"", 0o640)
        self.archive = logs / "error.log.14.gz"
        write_new(self.archive, b"synthetic", 0o640)
        os.utime(self.archive, (time.time() - 90 * 86400,) * 2)
        self.logs = LogArchiveRetention([(active, os.getuid(), os.getgid(), 4)], uid=os.getuid())
        self.local = LocalMaintenanceState(f.state.home / "maintenance", os.getuid())
        self.local.initialize()

        def backup():
            self.backups.prune(self.backups.create())
            return {"status": "ok", "code": "OK"}

        def logs_job():
            self.logs.execute(self.logs.plan())
            return {"status": "ok", "code": "OK"}

        self.jobs = {"resources": lambda: {"status": "ok", "code": "OK"},
                     "backup": backup, "logs": logs_job}

    def snapshot_command(self):
        output = io.BytesIO()
        errors = io.StringIO()
        with patch.object(installed_snapshot, "DeploymentState", return_value=self.fixture.state), \
                patch("ops.monitor.server_evidence.assert_weekly_healthy"), \
                patch.object(installed_snapshot, "ReleaseStore", return_value=self.fixture.store), \
                patch.object(installed_snapshot, "verifier_lock", contextlib.nullcontext), \
                patch.object(installed_snapshot, "load_verifier", return_value=None), \
                patch.object(installed_snapshot, "installed_observation", side_effect=lambda bundle: bundle), \
                patch.object(installed_snapshot.sys, "argv", ["axialmuse-monitor-snapshot"]), \
                patch.object(installed_snapshot.sys, "stdout", SimpleNamespace(buffer=output)), \
                contextlib.redirect_stderr(errors):
            status = installed_snapshot.main()
        return status, output.getvalue(), errors.getvalue()

    def test_green_chain_failure_latch_and_explicit_recovery_through_original_monitor(self):
        baseline = release_bundle(self.fixture.store)["snapshot"]
        self.assertEqual(self.local.execute(self.jobs)["status"], "ok")
        self.local.enable()
        self.assertEqual(release_bundle(self.fixture.store)["snapshot"], baseline)
        self.assertEqual(self.snapshot_command()[0], 0)
        self.assertFalse(self.archive.exists())
        snapshot = self.backups.snapshots()[-1][0]
        self.assertEqual(self.backups.restore_isolated(snapshot, self.root / "restored"), self.fixture.state.read_ledger())
        write_new(self.archive, b"synthetic", 0o666)
        failed = self.local.execute(self.jobs)
        self.assertEqual(failed["status"], "failed")
        self.assertEqual(failed["checks"][2]["code"], "MAINTENANCE_LOG_FILE")
        with self.assertRaisesRegex(DeploymentError, "MAINTENANCE_LOCAL_FAILED"):
            release_bundle(self.fixture.store)
        status, stdout, stderr = self.snapshot_command()
        self.assertEqual(status, 1)
        self.assertEqual(stdout, b"")
        self.assertIn("MAINTENANCE_LOCAL_FAILED", stderr)
        self.archive.chmod(0o640)
        self.local.execute(self.jobs)
        with self.assertRaisesRegex(DeploymentError, "MAINTENANCE_LOCAL_FAILED"):
            release_bundle(self.fixture.store)
        self.local.acknowledge(failed["id"])
        self.assertEqual(release_bundle(self.fixture.store)["snapshot"], baseline)

    def test_lifecycle_lock_failure_is_persisted_before_any_job_can_write(self):
        @contextlib.contextmanager
        def busy():
            raise DeploymentError("DEPLOY_VERIFIER_BUSY")
            yield

        result = self.local.execute(self.jobs, guard=busy)
        self.assertEqual(result["checks"][0]["code"], "DEPLOY_VERIFIER_BUSY")
        self.assertEqual(self.backups.snapshots(), [])
        self.assertTrue(self.archive.exists())
        self.assertEqual(self.local.records()[0]["result"]["status"], "failed")

    def test_worker_timeout_and_output_excess_become_nonzero_durable_results(self):
        for error, code in ((subprocess.TimeoutExpired("fixture", 1), "MAINTENANCE_JOB_TIMEOUT"),
                            (ProcessOutputLimit(), "MAINTENANCE_JOB_OUTPUT")):
            with self.subTest(code=code):
                def failed_command(*_args, **_kwargs):
                    raise error
                jobs = {**self.jobs, "resources": lambda: run_job("resources", command=failed_command)}
                result = self.local.execute(jobs)
                self.assertEqual(result["status"], "failed")
                self.assertEqual(result["checks"][0]["code"], code)
                self.assertEqual(self.backups.snapshots(), [])

    def test_monitor_does_not_ignore_pending_even_with_a_new_success(self):
        self.local.execute(self.jobs)
        self.local.enable()
        def interrupted():
            raise KeyboardInterrupt()
        with self.assertRaises(KeyboardInterrupt):
            self.local.execute({**self.jobs, "backup": interrupted})
        self.local.execute(self.jobs)
        with self.assertRaisesRegex(DeploymentError, "MAINTENANCE_LOCAL_PENDING"):
            release_bundle(self.fixture.store)


class MaintenanceTemplateTests(unittest.TestCase):
    def test_daily_service_requires_apparmor_and_one_var_mount(self):
        templates = Path(__file__).resolve().parents[2] / "ops/maintenance/templates"
        service = (templates / "axialmuse-local-maintenance.service").read_text()
        profile = (templates / "axialmuse-local-maintenance.apparmor").read_text()
        self.assertIn("ProtectSystem=strict\n", service)
        self.assertIn("ReadWritePaths=/var /run/log\n", service)
        self.assertIn("ReadOnlyPaths=/var/lib/axialmuse/deployment\n", service)
        self.assertIn("AppArmorProfile=axialmuse-local-maintenance\n", service)
        self.assertIn("Environment=AXIALMUSE_MAINTENANCE_APPARMOR=required\n", service)
        self.assertNotIn("AppArmorProfile=-", service)
        self.assertIn("profile axialmuse-local-maintenance ", profile)
        self.assertIn("/var/log/** rwkl,", profile)
        self.assertIn("/var/lib/axialmuse/log-retention/** rwkl,", profile)
        self.assertIn("/usr/local/lib/ wk,", profile)
        self.assertIn("/var/lib/axialmuse/deployment/lock wk,", profile)
        self.assertIn("/etc/logrotate.d/nginx k,", profile)
        self.assertIn("/etc/logrotate.d/rsyslog k,", profile)
        self.assertNotIn("/var/** rw", profile)
        self.assertNotIn("  ptrace,", profile)

    @unittest.skipUnless(shutil.which("apparmor_parser"), "需要 apparmor_parser")
    def test_apparmor_profile_compiles_without_loading(self):
        profile = Path(__file__).resolve().parents[2] / "ops/maintenance/templates/axialmuse-local-maintenance.apparmor"
        result = subprocess.run([shutil.which("apparmor_parser"), "--skip-kernel-load", "--skip-cache", str(profile)],
                                capture_output=True, timeout=15)
        self.assertEqual(result.returncode, 0, result.stderr.decode())

    @unittest.skipUnless(shutil.which("systemd-analyze"), "需要 systemd-analyze")
    def test_real_systemd_verifies_service_timer_in_isolated_root(self):
        templates = Path(__file__).resolve().parents[2] / "ops/maintenance/templates"
        with tempfile.TemporaryDirectory(prefix="axial-systemd-root-") as temporary:
            root = Path(temporary)
            units = root / "etc/systemd/system"
            units.mkdir(parents=True)
            names = ("axialmuse-local-maintenance.service", "axialmuse-local-maintenance.timer",
                     "axialmuse-ledger-backup.service", "axialmuse-ledger-backup.timer")
            for name in names:
                (units / name).write_bytes((templates / name).read_bytes())
            for target in ("sysinit", "basic", "shutdown", "timers", "local-fs"):
                (units / f"{target}.target").write_text("[Unit]\nDescription=Fixture\n")
            binary = root / "usr/local/sbin/axialmuse-local-maintenance"
            binary.parent.mkdir(parents=True)
            binary.write_text("#!/bin/sh\nexit 0\n")
            binary.chmod(0o755)
            weekly_binary = binary.with_name("axialmuse-ledger-backup")
            weekly_binary.write_text("#!/bin/sh\nexit 0\n")
            weekly_binary.chmod(0o755)
            result = subprocess.run([shutil.which("systemd-analyze"), "--root=" + str(root), "--man=no", "verify",
                *names],
                capture_output=True, timeout=15)
            self.assertEqual(result.returncode, 0, result.stderr.decode())


class WeeklyBackupTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="axial-weekly-backup-")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.fixture = ReleaseFixture(self.root)
        stage, identity = self.fixture.stage("a" * 40)
        self.fixture.approve(identity)
        self.fixture.engine.execute(stage=stage, identity=identity)
        self.now = int(time.time())
        self.local = WeeklyBackupState(self.fixture.state.home / "ledger-backup-maintenance",
                                       os.getuid(), clock=lambda: self.now)
        self.local.initialize()
        self.backups = LedgerBackups(self.fixture.state, self.root / "backups", clock=lambda: self.now)
        self.backups.initialize()
        self.jobs = {"resources": lambda: {"status": "ok", "code": "OK"}, "backup": self.backup}

    def backup(self):
        snapshot = self.backups.create()
        self.backups.prune(snapshot)
        return {"status": "ok", "code": "OK", "snapshot": snapshot.name,
                "snapshotSha256": digest(read_file(snapshot / "backup.json", os.getuid(), mode=0o600))}

    def healthy(self, *, force=False):
        with patch.object(weekly_backup, "WeeklyBackupState", return_value=self.local), \
                patch.object(weekly_backup, "LedgerBackups", return_value=self.backups):
            weekly_backup.assert_weekly_healthy(self.fixture.state, self.backups.root, force=force)

    def test_weekly_boundary_old_daily_gate_and_read_only_monitor(self):
        with self.assertRaisesRegex(DeploymentError, "MAINTENANCE_SUCCESS_MISSING"):
            self.healthy(force=True)
        self.local.execute(self.jobs)
        self.local.enable()
        daily = LocalMaintenanceState(self.root / "daily", os.getuid(), clock=lambda: self.now)
        daily.initialize()
        daily.execute({name: self.jobs["resources"] for name in daily.jobs})
        daily.enable()
        original = self.fixture.state.read_ledger()
        self.now += 7 * 86400
        self.healthy()
        with self.assertRaisesRegex(DeploymentError, "MAINTENANCE_STALE"):
            daily.assert_healthy()  # 仅改旧 timer 会在下一周前错误判过期。
        self.assertEqual(len(self.backups.snapshots()), 1)
        self.now += 86400
        self.healthy()
        self.now += 1
        with self.assertRaisesRegex(DeploymentError, "MAINTENANCE_STALE"):
            self.healthy()
        self.local.execute(self.jobs)
        self.healthy()
        self.assertEqual(self.fixture.state.read_ledger(), original)

    def test_two_distinct_weeks_restore_and_retention(self):
        self.local.execute(self.jobs)
        self.local.enable()
        first = self.backups.snapshots()[0][0]
        self.now += 7 * 86400
        self.local.execute(self.jobs)
        self.healthy()
        self.assertEqual(len(self.backups.snapshots()), 2)
        self.assertEqual(self.backups.restore_isolated(first, self.root / "restored"),
                         self.fixture.state.read_ledger())
        for _ in range(5):
            self.now += 7 * 86400
            self.local.execute(self.jobs)
        self.healthy()
        snapshots = self.backups.snapshots()
        self.assertFalse(first.exists())
        self.assertEqual(len(snapshots), 6)  # 恰好 35 天的边界副本仍保留。

    def test_missing_latest_backup_cannot_use_previous_week_as_success(self):
        self.local.execute(self.jobs)
        self.local.enable()
        first = self.backups.snapshots()[0][0]
        self.now += 7 * 86400
        self.local.execute(self.jobs)
        second = next(path for path, _ in self.backups.snapshots() if path != first)
        second.rename(self.root / "removed-latest")
        with self.assertRaisesRegex(DeploymentError, "MAINTENANCE_BACKUP_RUN_MISSING"):
            self.healthy()

    def test_missing_latest_backup_cannot_reuse_same_second_copy(self):
        self.local.execute(self.jobs)
        self.local.enable()
        first = self.backups.snapshots()[0][0]
        self.local.execute(self.jobs)
        second = next(path for path, _ in self.backups.snapshots() if path != first)
        second.rename(self.root / "removed-same-second")
        with self.assertRaisesRegex(DeploymentError, "MAINTENANCE_BACKUP_RUN_MISSING"):
            self.healthy()

    def test_resource_failure_and_pending_cannot_be_hidden_by_success(self):
        self.local.execute(self.jobs)
        self.local.enable()
        failed = self.local.execute({**self.jobs, "resources": lambda: {
            "status": "failed", "code": "MAINTENANCE_DISK_FREE_WARNING"}})
        self.assertEqual(failed["checks"][1]["status"], "blocked")
        self.assertEqual(len(self.backups.snapshots()), 1)
        self.now += 1
        self.local.execute(self.jobs)
        with self.assertRaisesRegex(DeploymentError, "MAINTENANCE_LOCAL_FAILED"):
            self.healthy()
        self.local.acknowledge(failed["id"])
        self.healthy()
        def interrupted():
            raise KeyboardInterrupt()
        with self.assertRaises(KeyboardInterrupt):
            self.local.execute({**self.jobs, "backup": interrupted})
        self.local.execute(self.jobs)
        with self.assertRaisesRegex(DeploymentError, "MAINTENANCE_LOCAL_PENDING"):
            self.healthy()

    def test_missing_roots_corrupt_copy_and_wrong_profile_fail_closed(self):
        self.local.execute(self.jobs)
        self.local.enable()
        snapshot = self.backups.snapshots()[0][0]
        content = (snapshot / "backup.json").read_bytes()
        (snapshot / "backup.json").write_bytes(b"corrupt")
        with self.assertRaisesRegex(DeploymentError, "MAINTENANCE_BACKUP_DIGEST"):
            self.healthy()
        (snapshot / "backup.json").write_bytes(content)
        moved = self.local.root.with_name("held-weekly-state")
        self.local.root.rename(moved)
        with self.assertRaisesRegex(DeploymentError, "MAINTENANCE_BACKUP_STATE_MISSING"):
            self.healthy()
        moved.rename(self.local.root)
        with self.assertRaisesRegex(DeploymentError, "MAINTENANCE_SCHEMA"):
            LocalMaintenanceState(self.local.root, os.getuid(), clock=lambda: self.now).check()
        self.backups.root.rename(self.root / "held-backups")
        with self.assertRaises(DeploymentError):
            self.healthy()

    def test_daily_backup_slot_does_not_create_or_prune(self):
        self.local.execute(self.jobs)
        self.local.enable()
        output = io.BytesIO()
        with patch.object(installed, "STATE", self.fixture.state.home), \
                patch.object(installed, "BACKUPS", self.backups.root), \
                patch.object(installed, "DeploymentState", return_value=self.fixture.state), \
                patch.object(installed.os, "geteuid", return_value=0), \
                patch.object(installed.sys, "stdout", SimpleNamespace(buffer=output)), \
                patch.object(weekly_backup, "WeeklyBackupState", return_value=self.local), \
                patch.object(weekly_backup, "LedgerBackups", return_value=self.backups), \
                patch.object(LedgerBackups, "create", side_effect=AssertionError("daily write")), \
                patch.object(LedgerBackups, "prune", side_effect=AssertionError("daily prune")):
            self.assertEqual(installed.worker("backup"), 0)
            self.assertEqual(installed.worker("backup"), 0)
        self.assertEqual(len(self.backups.snapshots()), 1)

    def test_daily_chain_checks_current_weekly_copy_and_persists_failure(self):
        self.local.execute(self.jobs)
        self.local.enable()
        daily = LocalMaintenanceState(self.fixture.state.home / "maintenance", os.getuid(), clock=lambda: self.now)
        daily.initialize()
        log_runs = []

        def check_weekly():
            self.healthy(force=True)
            return {"status": "ok", "code": "OK"}

        jobs = {"resources": lambda: {"status": "ok", "code": "OK"}, "backup": check_weekly,
                "logs": lambda: log_runs.append("logs") or {"status": "ok", "code": "OK"}}
        with patch.object(LedgerBackups, "create", side_effect=AssertionError("daily write")), \
                patch.object(LedgerBackups, "prune", side_effect=AssertionError("daily prune")):
            self.assertEqual(daily.execute(jobs)["status"], "ok")
            daily.enable()
            snapshot = self.backups.snapshots()[0][0]
            snapshot.rename(self.root / "missing-current-backup")
            failed = daily.execute(jobs)
        self.assertEqual(failed["status"], "failed")
        self.assertEqual(failed["checks"][1]["code"], "MAINTENANCE_BACKUP_MISSING")
        self.assertEqual(log_runs, ["logs", "logs"])
        with self.assertRaisesRegex(DeploymentError, "MAINTENANCE_LOCAL_FAILED"):
            release_bundle(self.fixture.store)

    def test_daily_entry_weekly_backup_logs_and_snapshot_failure_latch(self):
        public = PublicFixture()
        rules = [*default_rules(), {"kind": "canonical-slash", "from": "/writing", "to": "/writing/"}]
        public.baseline["rules"] = {rule["from"]: rule["to"] for rule in rules}
        public.bodies["/assets/app.js"] = b'console.log("fixture");\n'
        public.certificate["notAfter"] = (datetime.now(timezone.utc) + timedelta(days=90)).strftime(
            "%b %d %H:%M:%S %Y GMT")
        routes = tuple(public.pages)
        stage, identity = self.fixture.stage(
            "b" * 40, rules=rules, payload_index=public.bodies["/"],
            extra_payload={"payload/writing/index.html": public.bodies["/writing/"],
                           "payload/robots.txt": public.bodies["/robots.txt"]},
            payload_overrides={"payload/projects/index.html": public.bodies["/projects/"],
                               "payload/sitemap.xml": public.bodies["/sitemap.xml"]},
            metadata_transform=lambda metadata: {
                **metadata, "publicRoutesSha256": digest_public_routes(routes)})
        self.fixture.approve(identity, published_routes=routes, rules=rules)
        self.fixture.engine.execute(stage=stage, identity=identity)
        self.local.execute(self.jobs)
        self.local.enable()
        daily = LocalMaintenanceState(self.fixture.state.home / "maintenance", os.getuid())
        daily.initialize()
        logs = self.root / "daily-logs"
        logs.mkdir(mode=0o755)
        active = logs / "error.log"
        archive = logs / "error.log.14.gz"
        write_new(active, b"", 0o640)
        write_new(archive, b"synthetic", 0o640)
        os.utime(archive, (time.time() - 90 * 86400,) * 2)
        retention = LogArchiveRetention([(active, os.getuid(), os.getgid(), 4)], uid=os.getuid())
        before_ledger = self.fixture.state.read_ledger()
        before_current = self.fixture.store.current()
        before_backups = [(p.name, digest(read_file(p / "backup.json", os.getuid(), mode=0o600)))
                          for p, _ in self.backups.snapshots()]
        resource_failure = []

        def job(name):
            if name == "resources":
                return ({"status": "failed", "code": "MAINTENANCE_DISK_FREE_WARNING"} if resource_failure
                        else {"status": "ok", "code": "OK"})
            if name == "logs":
                retention.execute(retention.plan())
                return {"status": "ok", "code": "OK"}
            output = io.BytesIO()
            with patch.object(installed.sys, "stdout", SimpleNamespace(buffer=output)):
                installed.worker("backup")
            return {k: v for k, v in json.loads(output.getvalue()).items() if k != "schema"}

        def entry():
            output = io.StringIO()
            with patch.object(installed, "LocalMaintenanceState", return_value=daily), \
                    patch.object(installed, "verifier_lock", contextlib.nullcontext), \
                    patch.object(installed, "run_job", side_effect=job), \
                    patch.object(installed.sys, "argv", ["axialmuse-local-maintenance"]), \
                    contextlib.redirect_stdout(output), contextlib.redirect_stderr(io.StringIO()):
                status = installed.main()
            return status, json.loads(output.getvalue())

        def snapshot():
            output, errors = io.BytesIO(), io.StringIO()
            with patch.object(installed_snapshot, "DeploymentState", return_value=self.fixture.state), \
                    patch.object(installed_snapshot, "ReleaseStore", return_value=self.fixture.store), \
                    patch.object(installed_snapshot, "verifier_lock", contextlib.nullcontext), \
                    patch.object(installed_snapshot, "load_verifier", return_value=None), \
                    patch.object(installed_snapshot, "installed_observation", side_effect=lambda bundle: bundle), \
                    patch("ops.monitor.server_evidence.assert_weekly_healthy",
                          side_effect=lambda state, _path, **kw: weekly_backup.assert_weekly_healthy(
                              state, self.backups.root, **kw)), \
                    patch.object(installed_snapshot.sys, "argv", ["axialmuse-monitor-snapshot"]), \
                    patch.object(installed_snapshot.sys, "stdout", SimpleNamespace(buffer=output)), \
                    contextlib.redirect_stderr(errors):
                status = installed_snapshot.main()
            return status, output.getvalue(), errors.getvalue()

        # 云控制面和命令启动均为替身；固定命令映射到快照入口，结果来自当次执行。
        expected_command = b"#!/bin/sh\nexec /usr/bin/sudo -n /usr/local/sbin/axialmuse-monitor-snapshot\n"
        command = {"CommandId": "cmd-abcdefgh", "EnableParameter": False, "CommandType": "SHELL",
                   "Username": "axial-monitor", "Content": base64.b64encode(tat_transport.COMMAND).decode(),
                   "OutputCOSBucketUrl": "", "Timeout": 30, "WorkingDirectory": "/"}
        tasks = {}
        executions = []

        def call(action, body, _deadline):
            if action == "DescribeCommands":
                return {"TotalCount": 1, "CommandSet": [command]}
            if action == "InvokeCommand":
                self.assertEqual(body, {"CommandId": "cmd-abcdefgh", "InstanceIds": ["lhins-abcdefgh"]})
                invocation = f"inv-{len(executions) + 1:08d}"
                if base64.b64decode(command["Content"], validate=True) == expected_command:
                    status, output, errors = snapshot()
                else:
                    status, output, errors = 1, b"", "unsupported fixture command"
                executions.append((status, errors))
                tasks[invocation] = {"InvocationId": invocation, "CommandId": "cmd-abcdefgh",
                                     "InvocationTaskId": f"invt-{len(executions):08d}",
                                     "InstanceId": "lhins-abcdefgh", "TaskStatus": "SUCCESS" if status == 0 else "FAILED",
                                     "CreatedTime": datetime.now(timezone.utc).isoformat(),
                                     "CommandDocument": command,
                                     "TaskResult": {"ExitCode": status, "Dropped": 0,
                                                    "Output": base64.b64encode(output).decode()}}
                return {"InvocationId": invocation}
            if action == "DescribeInvocationTasks":
                invocation = body["Filters"][0]["Values"][0]
                return {"TotalCount": 1, "InvocationTaskSet": [tasks[invocation]]}
            raise AssertionError(f"unexpected cloud action: {action}")

        transport = tat_transport.TatTransport("cmd-abcdefgh", "lhins-abcdefgh", tat_transport.COMMAND_SHA256,
                                               "fixture-id", "fixture-key", call=call)
        policy = {key: public.baseline[key] for key in ("schema", "csp", "hsts", "addressDigest",
                                                       "minimumCertificateDays")}
        environment = {"MONITOR_POLICY_JSON": json.dumps(policy), "MONITOR_TAT_SECRET_ID": "fixture-id",
                       "MONITOR_TAT_SECRET_KEY": "fixture-key", "MONITOR_TAT_COMMAND_ID": "cmd-abcdefgh",
                       "MONITOR_TAT_INSTANCE_ID": "lhins-abcdefgh"}
        registry = self.root / "docs/contracts/project-experiences.json"
        registry.parent.mkdir(parents=True)
        registry.write_text(json.dumps({"kind": "axial_muse_project_experiences", "experiences": []}))
        monitor_count = []

        def monitor(*, healthy, reason="MAINTENANCE_LOCAL_FAILED", phase="bootstrap"):
            previous = len(executions)
            monitor_count.append(None)
            receipt_path = self.root / f"monitor-receipt-{len(monitor_count)}.json"
            with patch.dict(os.environ, environment, clear=True), \
                    patch.object(maintenance_runner, "TatTransport", return_value=transport), \
                    patch.object(maintenance_runner, "verified_source_sha", return_value="b" * 40), \
                    patch.object(public_health, "Transport", return_value=public), \
                    contextlib.redirect_stdout(io.StringIO()):
                status = maintenance_runner.main(["--period", "daily", "--root", str(self.root),
                                                  "--output", str(receipt_path)])
            receipt = json.loads(receipt_path.read_bytes())
            latest = executions[previous:]
            if healthy:
                self.assertEqual((status, receipt["status"]), (0, "passed"), receipt)
                self.assertEqual([item[0] for item in latest], [0, 0, 0])
                self.assertEqual([item["phase"] for item in receipt["serverReadEvidence"]],
                                 ["bootstrap", "before", "after"])
                self.assertEqual(receipt["terminalTaskEvidence"], [])
                self.assertTrue(receipt["serverLedgerInspected"])
            else:
                self.assertEqual((status, receipt["status"]), (1, "failed"))
                check = "monitor-bootstrap" if phase == "bootstrap" else f"server-evidence:{phase}"
                self.assertEqual(len(receipt["terminalTaskEvidence"]), 1)
                diagnostic = receipt["terminalTaskEvidence"][0]
                self.assertEqual(diagnostic["phase"], phase)
                self.assertEqual(diagnostic["taskIdSha256"], digest(f"invt-{len(executions):08d}".encode()))
                self.assertEqual(diagnostic["invocationIdSha256"], digest(f"inv-{len(executions):08d}".encode()))
                self.assertEqual((diagnostic["taskStatus"], diagnostic["exitCode"]), ("FAILED", 1))
                self.assertIn({"check": check, "status": "failed", "code": "MONITOR_TAT_TERMINAL",
                               "terminalTaskEvidenceSha256": digest(public_health.canonical(diagnostic))},
                              receipt["checks"])
                self.assertEqual([item[0] for item in latest], [1] if phase == "bootstrap" else [0, 0, 1])
                self.assertIn(reason, latest[-1][1])
            return receipt

        with patch.object(installed, "STATE", self.fixture.state.home), \
                patch.object(installed, "BACKUPS", self.backups.root), \
                patch.object(installed, "DeploymentState", return_value=self.fixture.state), \
                patch.object(installed.os, "geteuid", return_value=0), \
                patch.object(weekly_backup, "WeeklyBackupState", return_value=self.local), \
                patch.object(weekly_backup, "LedgerBackups", return_value=self.backups), \
                patch.object(LedgerBackups, "create", side_effect=AssertionError("daily backup write")), \
                patch.object(LedgerBackups, "prune", side_effect=AssertionError("daily backup prune")):
            status, result = entry()
            self.assertEqual((status, result["status"]), (0, "ok"))
            daily.enable()
            self.assertFalse(archive.exists())
            self.assertEqual(snapshot()[0], 0)
            monitor(healthy=True)
            # 每日回执仍健康时，监测也必须独立核验绑定的周备份。
            backup = self.backups.snapshots()[0][0]
            displaced = self.root / "displaced-backup"
            backup.rename(displaced)
            monitor(healthy=False, reason="MAINTENANCE_BACKUP_MISSING")
            displaced.rename(backup)
            monitor(healthy=True)

            # 公网采样期间出现故障时，最后一次认证读取也必须让回执失败。
            during_probe = []
            def fail_during_probe(_secure, _host, _path, result):
                if not during_probe:
                    resource_failure.append(True)
                    during_probe.append(entry()[1])
                return result
            public.transform = fail_during_probe
            monitor(healthy=False, phase="after")
            public.transform = lambda _secure, _host, _path, result: result
            self.assertEqual(during_probe[0]["status"], "failed")
            resource_failure.clear()
            self.assertEqual(entry()[0], 0)
            daily.acknowledge(during_probe[0]["id"])
            monitor(healthy=True)

            write_new(archive, b"synthetic", 0o666)
            status, failed = entry()
            self.assertEqual((status, failed["status"]), (1, "failed"))
            self.assertEqual(failed["checks"][2]["code"], "MAINTENANCE_LOG_FILE")
            snapshot_status, snapshot_output, snapshot_error = snapshot()
            self.assertEqual((snapshot_status, snapshot_output), (1, b""))
            self.assertIn("MAINTENANCE_LOCAL_FAILED", snapshot_error)
            monitor(healthy=False)
            archive.chmod(0o640)
            os.utime(archive, (time.time() - 90 * 86400,) * 2)
            self.assertEqual(entry()[0], 0)
            self.assertEqual(snapshot()[0], 1)
            monitor(healthy=False)
            daily.acknowledge(failed["id"])
            self.assertEqual(snapshot()[0], 0)
            monitor(healthy=True)
            write_new(archive, b"synthetic", 0o640)
            os.utime(archive, (time.time() - 90 * 86400,) * 2)
            resource_failure.append(True)
            status, failed = entry()
            self.assertEqual(status, 1)
            self.assertEqual([check["status"] for check in failed["checks"]], ["failed", "blocked", "blocked"])
            self.assertTrue(archive.exists())
            self.assertIn("MAINTENANCE_LOCAL_FAILED", snapshot()[2])
            monitor(healthy=False)
            resource_failure.clear()
            self.assertEqual(entry()[0], 0)
            daily.acknowledge(failed["id"])
            self.assertEqual(snapshot()[0], 0)
            monitor(healthy=True)
            self.assertFalse(archive.exists())
            write_new(archive, b"synthetic", 0o640)
            os.utime(archive, (time.time() - 90 * 86400,) * 2)
            backup = self.backups.snapshots()[0][0]
            displaced = self.root / "displaced-backup"
            backup.rename(displaced)
            status, failed = entry()
            self.assertEqual(status, 1)
            self.assertEqual([check["status"] for check in failed["checks"]], ["ok", "failed", "ok"])
            self.assertEqual(failed["checks"][1]["code"], "MAINTENANCE_BACKUP_MISSING")
            self.assertFalse(archive.exists())
            self.assertIn("MAINTENANCE_LOCAL_FAILED", snapshot()[2])
            monitor(healthy=False)
            displaced.rename(backup)
            self.assertEqual(entry()[0], 0)
            self.assertEqual(snapshot()[0], 1)
            daily.acknowledge(failed["id"])
            self.assertEqual(snapshot()[0], 0)
            monitor(healthy=True)
        self.assertEqual(self.fixture.state.read_ledger(), before_ledger)
        self.assertEqual(self.fixture.store.current(), before_current)
        self.assertEqual([(p.name, digest(read_file(p / "backup.json", os.getuid(), mode=0o600)))
                          for p, _ in self.backups.snapshots()], before_backups)

    def test_real_backup_worker_returns_bound_snapshot_and_digest(self):
        import json
        output = io.BytesIO()
        with patch.object(installed, "STATE", self.fixture.state.home), \
                patch.object(installed, "BACKUPS", self.backups.root), \
                patch.object(installed, "DeploymentState", return_value=self.fixture.state), \
                patch.object(installed, "LedgerBackups", return_value=self.backups), \
                patch.object(installed.os, "geteuid", return_value=0), \
                patch.object(installed.sys, "stdout", SimpleNamespace(buffer=output)):
            self.assertEqual(installed.worker("weekly-backup"), 0)
        result = json.loads(output.getvalue())
        snapshot = self.backups.snapshots()[0][0]
        self.assertEqual(result["snapshot"], snapshot.name)
        self.assertEqual(result["snapshotSha256"], digest((snapshot / "backup.json").read_bytes()))

    def test_weekly_entry_runs_only_resources_and_backup(self):
        output = io.StringIO()
        calls = []
        def job(name):
            calls.append(name)
            return self.backup() if name == "weekly-backup" else self.jobs["resources"]()
        with patch.object(weekly_backup.sys, "argv", ["axialmuse-ledger-backup"]), \
                patch.object(weekly_backup.os, "geteuid", return_value=0), \
                patch.object(weekly_backup, "WeeklyBackupState", return_value=self.local), \
                patch.object(weekly_backup, "verifier_lock", contextlib.nullcontext), \
                patch.object(installed, "run_job", side_effect=job), contextlib.redirect_stdout(output):
            self.assertEqual(weekly_backup.main(), 0)
        self.assertEqual(calls, ["resources", "weekly-backup"])
        self.assertEqual(len(self.backups.snapshots()), 1)

    def test_launcher_failure_is_recorded_in_weekly_state(self):
        from ops import runtime_bootstrap
        errors = io.StringIO()
        with patch.object(runtime_bootstrap.sys, "argv", ["bootstrap", "axialmuse-ledger-backup"]), \
                patch.object(runtime_bootstrap, "launch", side_effect=BlockingIOError()), \
                patch.object(runtime_bootstrap, "record_maintenance_failure") as record, \
                contextlib.redirect_stderr(errors):
            self.assertEqual(runtime_bootstrap.main(), 1)
        record.assert_called_once_with("DEPLOY_VERIFIER_BUSY",
            root=Path("/var/lib/axialmuse/ledger-backup-maintenance"))

    def test_weekly_initialize_only_creates_its_own_roots(self):
        self.local.root.rename(self.local.root.with_name("held-state"))
        self.backups.root.rename(self.root / "held-backups")
        with patch.object(weekly_backup.sys, "argv", ["axialmuse-ledger-backup-state", "--initialize"]), \
                patch.object(weekly_backup.os, "geteuid", return_value=0), \
                patch.object(weekly_backup, "DeploymentState", return_value=self.fixture.state), \
                patch.object(weekly_backup, "WeeklyBackupState", return_value=self.local), \
                patch.object(weekly_backup, "verifier_lock", contextlib.nullcontext), \
                patch.object(weekly_backup, "LedgerBackups", return_value=self.backups), \
                patch.object(installed, "BACKUPS", self.backups.root), \
                patch.object(installed, "logs_job", side_effect=AssertionError("unexpected log cleanup")):
            self.assertEqual(weekly_backup.manage(), 0)
        self.local.check()
        self.backups.check()
        self.assertEqual(self.local.records(), [])
        self.assertEqual(self.backups.snapshots(), [])
        self.assertFalse((self.fixture.state.home / "maintenance").exists())
        self.assertFalse((self.fixture.state.home / "log-retention").exists())

    def test_weekly_enable_resumes_durable_activation(self):
        from ops.maintenance import local_state
        self.local.execute(self.jobs)
        with patch.object(local_state.os, "replace", side_effect=OSError("interrupted activation")):
            with self.assertRaises(OSError):
                self.local.enable()
        with patch.object(weekly_backup.sys, "argv", ["axialmuse-ledger-backup-state", "--enable"]), \
                patch.object(weekly_backup.os, "geteuid", return_value=0), \
                patch.object(weekly_backup, "WeeklyBackupState", return_value=self.local), \
                patch.object(weekly_backup, "verifier_lock", contextlib.nullcontext), \
                patch.object(weekly_backup, "LedgerBackups", return_value=self.backups):
            self.assertEqual(weekly_backup.manage(), 0)
        self.healthy()

    def test_snapshot_monitor_propagates_weekly_failure(self):
        self.local.execute(self.jobs)
        self.local.enable()
        with patch("ops.monitor.server_evidence.assert_weekly_healthy", side_effect=lambda *a, **k: self.healthy()):
            baseline = release_bundle(self.fixture.store)["snapshot"]
            self.assertEqual(release_bundle(self.fixture.store)["snapshot"], baseline)
            self.local.execute({**self.jobs, "backup": lambda: {
                "status": "failed", "code": "MAINTENANCE_BACKUP_DIGEST"}})
            with self.assertRaisesRegex(DeploymentError, "MAINTENANCE_LOCAL_FAILED"):
                release_bundle(self.fixture.store)

    def test_installed_monitor_rejects_both_backup_roots_missing(self):
        self.local.execute(self.jobs)
        self.local.enable()
        self.local.root.rename(self.local.root.with_name("held-state"))
        self.backups.root.rename(self.root / "held-backups")
        with patch.object(weekly_backup, "WeeklyBackupState", return_value=self.local):
            with self.assertRaisesRegex(DeploymentError, "MAINTENANCE_BACKUP_STATE_MISSING"):
                weekly_backup.assert_weekly_healthy(self.fixture.state, self.backups.root, required=True)
        with patch("ops.monitor.installed_snapshot.release_bundle", side_effect=DeploymentError("MAINTENANCE_BACKUP_STATE_MISSING")) as probe, \
                patch("ops.monitor.installed_snapshot.DeploymentState", return_value=self.fixture.state), \
                patch("ops.monitor.installed_snapshot.ReleaseStore", return_value=self.fixture.store), \
                patch("ops.monitor.installed_snapshot.load_verifier", return_value=None), \
                patch("ops.monitor.installed_snapshot.verifier_lock", contextlib.nullcontext), \
                patch.object(installed_snapshot.sys, "argv", ["axialmuse-monitor-snapshot"]), \
                contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(installed_snapshot.main(), 1)
        self.assertIs(probe.call_args.kwargs["weekly_required"], True)

    @unittest.skipUnless(shutil.which("systemd-analyze"), "需要 systemd-analyze")
    def test_real_weekly_calendar_keeps_seven_day_interval(self):
        timer = Path(__file__).resolve().parents[2] / "ops/maintenance/templates/axialmuse-ledger-backup.timer"
        config = configparser.ConfigParser(interpolation=None)
        config.read(timer)
        result = subprocess.run([shutil.which("systemd-analyze"), "calendar", "--iterations=2",
                                 "--base-time=2026-11-25 00:00:00 UTC", config["Timer"]["OnCalendar"]],
                                capture_output=True, timeout=15, env={**os.environ, "TZ": "UTC"})
        self.assertEqual(result.returncode, 0, result.stderr.decode())
        self.assertIn("2026-11-30 22:17:00", result.stdout.decode())
        self.assertIn("2026-12-07 22:17:00", result.stdout.decode())


if __name__ == "__main__":
    unittest.main()
