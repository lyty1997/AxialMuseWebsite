"""动态基线、云证据新鲜度和失败回执的端到端边界。"""

import copy
import io
import json
import os
import subprocess
import tempfile
import unittest
from contextlib import redirect_stdout
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from ops.monitor import dns_health, public_health
from ops.monitor.maintenance_runner import baseline_from_bundle, check_resource_failure, main, public_receipt, run_maintenance
from ops.monitor.periodic import run_period
from ops.monitor.public_health import HealthError, write_receipt
from ops.monitor.resource_protocol import Observations
from ops.monitor.terminal_evidence import TatTerminalError
from test_public_health import Fixture
import test_tat_transport as tat_fixtures


class AuthenticatedFixture:
    def fetch_observation(self):
        return {"payload": self.fetch(), "evidence": {
            "schema": 1, "invocationId": "inv-abcdefgh", "commandId": "cmd-abcdefgh",
            "instanceId": "lhins-abcdefgh", "createdTime": datetime.now(timezone.utc).isoformat(),
            "commandSha256": "a" * 64, "outputSha256": "b" * 64}}


class MaintenanceRunnerTests(unittest.TestCase):
    def setUp(self):
        fixture = Fixture()
        self.baseline = fixture.baseline
        self.policy = {key: self.baseline[key] for key in ("schema", "csp", "hsts", "addressDigest",
                                                           "minimumCertificateDays")}
        self.snapshot = {"schema": 1, "identity": self.baseline["identity"],
                         "ledgerSha256": self.baseline["ledgerSha256"], "ledgerHistorySha256": "f" * 64,
                         "ledgerHistoryEntries": 2, "publishedRoutes": self.baseline["pages"], "redirectEdges": []}
        self.bundle = {"schema": 1, "observedAtUtc": datetime.now(timezone.utc).isoformat(),
                       "snapshot": self.snapshot, "release": {key: self.baseline[key]
                                                               for key in ("files", "pages", "rules")}}

    def test_fresh_bundle_and_independent_policy_build_expected_baseline(self):
        self.assertEqual(baseline_from_bundle(self.bundle, self.policy, datetime.now(timezone.utc).timestamp()),
                         self.baseline)

    def test_expired_future_invalid_policy_and_noncanonical_files_fail(self):
        for mutation in ("old", "future", "policy", "identity", "file", "extra"):
            with self.subTest(mutation=mutation):
                bundle, policy = copy.deepcopy(self.bundle), copy.deepcopy(self.policy)
                if mutation == "old":
                    bundle["observedAtUtc"] = (datetime.now(timezone.utc) - timedelta(seconds=121)).isoformat()
                elif mutation == "future":
                    bundle["observedAtUtc"] = (datetime.now(timezone.utc) + timedelta(seconds=6)).isoformat()
                elif mutation == "policy":
                    policy["minimumCertificateDays"] = 0
                elif mutation == "identity":
                    bundle["snapshot"]["identity"]["commit_sha"] = "not-a-sha"
                elif mutation == "file":
                    bundle["release"]["files"]["/../secret"] = "a" * 64
                else:
                    bundle["release"]["ignored"] = True
                with self.assertRaises(HealthError):
                    baseline_from_bundle(bundle, policy, datetime.now(timezone.utc).timestamp())

    def test_every_read_rejects_changed_identity_ledger_or_release(self):
        for kind in ("identity", "ledger", "files", "rules", "history"):
            with self.subTest(kind=kind):
                changed = copy.deepcopy(self.bundle)
                if kind == "identity":
                    changed["snapshot"]["identity"]["commit_sha"] = "b" * 40
                elif kind == "ledger":
                    changed["snapshot"]["ledgerSha256"] = "a" * 64
                elif kind == "files":
                    changed["release"]["files"]["/"] = "a" * 64
                elif kind == "rules":
                    changed["release"]["rules"] = {}
                else:
                    changed["snapshot"]["ledgerHistorySha256"] = "a" * 64
                class Transport(AuthenticatedFixture):
                    def __init__(self, first, second):
                        self.values = iter((first, second))
                    def fetch(self):
                        return next(self.values)
                def runner(_period, _baseline, reader, **_kwargs):
                    reader("1" * 64)
                with self.assertRaisesRegex(HealthError, "MONITOR_SNAPSHOT_DRIFT"):
                    run_maintenance("daily", Transport(self.bundle, changed), self.policy, root=Path("/fixture"),
                                    runner=runner)

    def test_bootstrap_wall_clock_jump_and_slow_fetch_are_rejected(self):
        class Transport(AuthenticatedFixture):
            def fetch(inner_self):
                return self.bundle
        for walls, monotonic, code in (([1000, 1000], [0, 121], "MONITOR_EVIDENCE_TIMEOUT"),
                                       ([1000, 1010], [0, 0], "MONITOR_CLOCK_DRIFT")):
            with self.subTest(code=code):
                with self.assertRaisesRegex(HealthError, code):
                    run_maintenance("daily", Transport(), self.policy, root=Path("/fixture"),
                                    now=iter(walls).__next__, monotonic=iter(monotonic).__next__)

    def test_missing_configuration_creates_failed_receipt_without_credentials(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "receipt.json"
            with patch.dict(os.environ, {}, clear=True), redirect_stdout(io.StringIO()):
                status = main(["--period", "daily", "--root", str(Path(directory)), "--output", str(path)])
            self.assertEqual(status, 1)
            receipt = json.loads(path.read_text())
            self.assertEqual(receipt["status"], "failed")
            self.assertEqual(receipt["checks"][0]["check"], "monitor-bootstrap")
            self.assertFalse(receipt["serverLedgerInspected"])
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)

    def test_missing_cloud_identity_fails_before_cloud_access(self):
        base = {"MONITOR_POLICY_JSON": json.dumps(self.policy), "MONITOR_TAT_SECRET_ID": "fixture-id",
                "MONITOR_TAT_SECRET_KEY": "fixture-key", "MONITOR_TAT_COMMAND_ID": "cmd-abcdefgh",
                "MONITOR_TAT_INSTANCE_ID": "lhins-abcdefgh"}
        for name in ("MONITOR_TAT_COMMAND_ID", "MONITOR_TAT_INSTANCE_ID"):
            for value in (None, ""):
                with self.subTest(name=name, value=value), tempfile.TemporaryDirectory() as directory:
                    environment = dict(base)
                    if value is None:
                        del environment[name]
                    else:
                        environment[name] = value
                    output = Path(directory) / "receipt.json"
                    with patch.dict(os.environ, environment, clear=True), \
                            patch("ops.monitor.tat_transport.TatTransport._call") as call, \
                            redirect_stdout(io.StringIO()):
                        status = main(["--period", "daily", "--root", directory, "--output", str(output)])
                    receipt = json.loads(output.read_bytes())
                    self.assertEqual((status, receipt["status"], receipt["checks"][0]["code"]),
                                     (1, "failed", "MONITOR_TAT_CONFIG"))
                    call.assert_not_called()

    def test_resource_failure_envelope_is_strict_and_reaches_failed_receipt(self):
        code = "MAINTENANCE_INODE_USED_CRITICAL"
        for value in ({"schema": True, "resourceFailure": code},
                      {"schema": 1, "resourceFailure": "PRIVATE_DATA"},
                      {"schema": 1, "resourceFailure": code, "extra": "private"},
                      {"schema": 1, "resourceFailure": []}):
            with self.subTest(value=value), self.assertRaisesRegex(HealthError, "MONITOR_BUNDLE"):
                check_resource_failure(value)
        class Transport(AuthenticatedFixture):
            def fetch(self):
                return {"schema": 1, "resourceFailure": code}
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            output = root / "receipt.json"
            environment = {"MONITOR_POLICY_JSON": json.dumps(self.policy), "MONITOR_TAT_SECRET_ID": "fake-id",
                           "MONITOR_TAT_SECRET_KEY": "fake-key", "MONITOR_TAT_COMMAND_ID": "cmd-abcdefgh",
                           "MONITOR_TAT_INSTANCE_ID": "lhins-abcdefgh"}
            with patch.dict(os.environ, environment, clear=True), \
                    patch("ops.monitor.maintenance_runner.TatTransport", return_value=Transport()), \
                    patch("ops.monitor.maintenance_runner.verified_source_sha", return_value="c" * 40), \
                    redirect_stdout(io.StringIO()):
                status = main(["--period", "daily", "--root", str(root), "--output", str(output)])
            receipt = json.loads(output.read_text())
            self.assertEqual(status, 1)
            self.assertEqual(receipt["checks"][0]["code"], code)
            self.assertNotIn("fake-key", json.dumps(receipt))

    def test_resource_failure_after_baseline_is_not_mistaken_for_snapshot_drift(self):
        code = "MAINTENANCE_DISK_FREE_WARNING"
        class Transport(AuthenticatedFixture):
            def __init__(self, bundle):
                self.values = iter((bundle, {"schema": 1, "resourceFailure": code}))
            def fetch(self):
                return next(self.values)
        def runner(_period, _baseline, reader, **_kwargs):
            reader("1" * 64)
        with self.assertRaisesRegex(HealthError, code):
            run_maintenance("daily", Transport(self.bundle), self.policy, root=Path("/fixture"), runner=runner)

    def test_shared_receipt_excludes_private_expiry_and_unknown_fields(self):
        receipt = {"schema": 1, "period": "monthly", "status": "failed", "failedCount": 1, "checkCount": 1,
                   "serverReadEvidence": [], "resourceObservations": [], "drillObservations": [],
                   "terminalTaskEvidence": [],
                   "content": [{"private": "secret"}], "checks": [{"check": "expiry:domain", "status": "failed",
                   "code": "MONTHLY_EXPIRY_APPROACHING", "daysRemaining": 3, "private": "secret"}]}
        projected = public_receipt(receipt)
        self.assertEqual(projected["checks"], [{"check": "expiry:domain", "status": "failed",
                                                "code": "MONTHLY_EXPIRY_APPROACHING"}])
        self.assertNotIn("secret", json.dumps(projected))
        self.assertNotIn("daysRemaining", json.dumps(projected))

    def test_terminal_bootstrap_identity_survives_real_transport_to_redacted_receipt(self):
        fixture = tat_fixtures.TatTransportTests()
        fixture.setUp()
        fixture.task.update(InvocationTaskId="invt-abcdefgh", TaskStatus="FAILED",
                            TaskResult={"ExitCode": 1, "Dropped": 0, "Output": tat_fixtures.b64(b"private output")})
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            output = root / "receipt.json"
            environment = {"MONITOR_POLICY_JSON": json.dumps(self.policy), "MONITOR_TAT_SECRET_ID": "fake-id",
                           "MONITOR_TAT_SECRET_KEY": "fake-key", "MONITOR_TAT_COMMAND_ID": "cmd-abcdefgh",
                           "MONITOR_TAT_INSTANCE_ID": "lhins-abcdefgh"}
            with patch.dict(os.environ, environment, clear=True), \
                    patch("ops.monitor.maintenance_runner.TatTransport", return_value=fixture.transport()), \
                    patch("ops.monitor.maintenance_runner.verified_source_sha", return_value="c" * 40), \
                    redirect_stdout(io.StringIO()):
                status = main(["--period", "daily", "--root", str(root), "--output", str(output)])
            receipt = json.loads(output.read_bytes())
        self.assertEqual((status, receipt["status"]), (1, "failed"))
        self.assertEqual(receipt["serverReadEvidence"], [])
        self.assertEqual(len(receipt["terminalTaskEvidence"]), 1)
        evidence = receipt["terminalTaskEvidence"][0]
        self.assertEqual(evidence, {
            "phase": "bootstrap", "invocationIdSha256": public_health.digest(fixture.invocation_id.encode()),
            "taskIdSha256": public_health.digest(b"invt-abcdefgh"), "taskStatus": "FAILED",
            "createdAtUtc": fixture.task["CreatedTime"], "exitCode": 1,
        })
        self.assertEqual(receipt["checks"], [{"check": "monitor-bootstrap", "status": "failed",
            "code": "MONITOR_TAT_TERMINAL", "terminalTaskEvidenceSha256": public_health.digest(public_health.canonical(evidence))}])
        serialized = json.dumps(receipt)
        for private in (fixture.invocation_id, fixture.task["InvocationTaskId"], fixture.command_id,
                        fixture.instance_id, "private output", "fake-key"):
            self.assertNotIn(private, serialized)

    def test_terminal_failure_in_each_later_phase_cannot_be_swallowed(self):
        for failed_phase, index in (("before", 2), ("after", 3), ("monthly-final", 4)):
            with self.subTest(phase=failed_phase):
                fixture = tat_fixtures.TatTransportTests()
                fixture.setUp()
                fixture.task.update(InvocationTaskId="invt-abcdefgh", TaskStatus="FAILED",
                                    TaskResult={"ExitCode": 1, "Dropped": 0, "Output": tat_fixtures.b64(b"private")})
                bundle = self.bundle
                class Transport(AuthenticatedFixture):
                    def __init__(self):
                        self.count = 0
                    def fetch(self):
                        return bundle
                    def fetch_observation(self):
                        self.count += 1
                        if self.count == index:
                            return fixture.transport().fetch_observation()
                        return super().fetch_observation()
                def runner(_period, _baseline, reader, **_kwargs):
                    for phase in ("before", "after", "monthly-final"):
                        try:
                            reader("1" * 64, phase=phase)
                        except TatTerminalError as error:
                            # 上层捕获异常后不能改写已保留的任务身份。
                            error.diagnostic["taskIdSha256"] = "f" * 64
                    return {"schema": 1, "period": "daily", "status": "passed", "checks": [],
                            "checkCount": 0, "failedCount": 0, "serverLedgerInspected": True,
                            "productionMutationsPerformed": False, "localQualityCommandsExecuted": 0}
                receipt = run_maintenance("daily", Transport(), self.policy, root=Path("/fixture"), runner=runner)
                self.assertEqual(receipt["status"], "failed")
                self.assertEqual(receipt["failedCount"], 1)
                self.assertEqual(receipt["terminalTaskEvidence"][0]["phase"], failed_phase)
                self.assertEqual(receipt["terminalTaskEvidence"][0]["taskIdSha256"],
                                 public_health.digest(b"invt-abcdefgh"))
                projected = public_receipt(receipt)
                self.assertEqual(projected["terminalTaskEvidence"], receipt["terminalTaskEvidence"])
                self.assertEqual(projected["checks"][0]["code"], "MONITOR_TAT_TERMINAL")

    def test_terminal_evidence_is_not_recorded_when_the_clock_drifts(self):
        fixture = tat_fixtures.TatTransportTests()
        fixture.setUp()
        fixture.task.update(InvocationTaskId="invt-abcdefgh", TaskStatus="FAILED",
                            TaskResult={"ExitCode": 1, "Dropped": 0, "Output": tat_fixtures.b64(b"private")})
        observations = Observations()
        with self.assertRaisesRegex(HealthError, "MONITOR_CLOCK_DRIFT"):
            run_maintenance("daily", fixture.transport(), self.policy, root=Path("/fixture"),
                            observations=observations, now=iter([1000, 1010]).__next__,
                            monotonic=iter([0, 0]).__next__)
        self.assertEqual(observations.terminal_tasks, [])

    def test_terminal_evidence_survives_mutation_of_a_previous_receipt(self):
        observations = Observations()
        created = datetime.now(timezone.utc).isoformat()
        evidence = {"invocationIdSha256": "a" * 64, "taskIdSha256": "b" * 64, "taskStatus": "FAILED",
                    "createdAtUtc": created, "exitCode": 1}
        observations.terminal_failure("before", evidence, datetime.fromisoformat(created).timestamp())
        first = observations.merge({"checks": []})
        first["terminalTaskEvidence"].clear()
        second = observations.merge({"checks": []})
        self.assertEqual(len(second["terminalTaskEvidence"]), 1)
        self.assertEqual(second["status"], "failed")
        self.assertEqual(second["checks"][0]["code"], "MONITOR_TAT_TERMINAL")

    def test_terminal_receipt_rejects_unbound_or_extra_private_evidence(self):
        evidence = {"phase": "bootstrap", "invocationIdSha256": "a" * 64, "taskIdSha256": "b" * 64,
                    "taskStatus": "FAILED", "createdAtUtc": datetime.now(timezone.utc).isoformat(), "exitCode": 1}
        fingerprint = public_health.digest(public_health.canonical(evidence))
        base = {"schema": 1, "period": "daily", "status": "failed", "checkCount": 1, "failedCount": 1,
                "serverReadEvidence": [], "resourceObservations": [], "drillObservations": [],
                "terminalTaskEvidence": [evidence], "checks": [{"check": "monitor-bootstrap", "status": "failed",
                "code": "MONITOR_TAT_TERMINAL", "terminalTaskEvidenceSha256": fingerprint}]}
        self.assertEqual(public_receipt(base)["terminalTaskEvidence"], [evidence])
        timeout = copy.deepcopy(base)
        timeout["terminalTaskEvidence"][0].update(taskStatus="TIMEOUT", exitCode=-1)
        timeout["checks"][0]["terminalTaskEvidenceSha256"] = public_health.digest(
            public_health.canonical(timeout["terminalTaskEvidence"][0]))
        self.assertEqual(public_receipt(timeout)["terminalTaskEvidence"][0]["exitCode"], -1)
        for kind in ("missing", "extra", "unbound", "bad-reference", "wrong-code", "passed-check", "passed-receipt", "wrong-count",
                     "bad-phase", "bad-exit", "bad-hash", "running-status", "zero-exit", "duplicate"):
            with self.subTest(kind=kind):
                receipt = copy.deepcopy(base)
                if kind == "missing":
                    del receipt["terminalTaskEvidence"]
                elif kind == "extra":
                    receipt["terminalTaskEvidence"][0]["private"] = "secret"
                elif kind == "unbound":
                    receipt["checks"][0]["terminalTaskEvidenceSha256"] = "c" * 64
                elif kind == "bad-reference":
                    receipt["checks"][0]["terminalTaskEvidenceSha256"] = []
                elif kind == "wrong-code":
                    receipt["checks"][0]["code"] = "MONITOR_OTHER"
                elif kind == "passed-check":
                    receipt["checks"][0]["status"] = "passed"
                elif kind == "passed-receipt":
                    receipt["status"] = "passed"
                elif kind == "wrong-count":
                    receipt["checkCount"] = receipt["failedCount"] = 2
                elif kind == "bad-phase":
                    receipt["terminalTaskEvidence"][0]["phase"] = "unknown"
                elif kind == "bad-exit":
                    receipt["terminalTaskEvidence"][0]["exitCode"] = True
                elif kind == "bad-hash":
                    receipt["terminalTaskEvidence"][0]["taskIdSha256"] = "invalid"
                elif kind == "running-status":
                    receipt["terminalTaskEvidence"][0]["taskStatus"] = "RUNNING"
                elif kind == "zero-exit":
                    receipt["terminalTaskEvidence"][0]["exitCode"] = 0
                else:
                    receipt["terminalTaskEvidence"].append(copy.deepcopy(receipt["terminalTaskEvidence"][0]))
                    receipt["checks"].append(copy.deepcopy(receipt["checks"][0]))
                    receipt["checkCount"] = receipt["failedCount"] = 2
                if kind in ("extra", "bad-phase", "bad-exit", "bad-hash", "running-status", "zero-exit"):
                    receipt["checks"][0]["terminalTaskEvidenceSha256"] = public_health.digest(
                        public_health.canonical(receipt["terminalTaskEvidence"][0]))
                with self.assertRaises(HealthError):
                    public_receipt(receipt)

    def test_weekly_cli_runs_full_binding_without_external_links(self):
        fixture = Fixture()
        fixture.certificate["notAfter"] = (datetime.now(timezone.utc) + timedelta(days=90)).strftime(
            "%b %d %H:%M:%S %Y GMT")
        class Transport(AuthenticatedFixture):
            def fetch(inner_self):
                value = copy.deepcopy(self.bundle)
                value["observedAtUtc"] = datetime.now(timezone.utc).isoformat()
                return value
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "docs/contracts").mkdir(parents=True)
            (root / "docs/contracts/project-experiences.json").write_text(json.dumps({
                "kind": "axial_muse_project_experiences", "experiences": [{"status": "planned"}]}))
            output = root / "receipt.json"
            environment = {"MONITOR_POLICY_JSON": json.dumps(self.policy), "MONITOR_TAT_SECRET_ID": "fake-id",
                           "MONITOR_TAT_SECRET_KEY": "fake-key", "MONITOR_TAT_COMMAND_ID": "cmd-abcdefgh",
                           "MONITOR_TAT_INSTANCE_ID": "lhins-abcdefgh"}
            with patch.dict(os.environ, environment, clear=True), \
                    patch("ops.monitor.maintenance_runner.TatTransport", return_value=Transport()), \
                    patch("ops.monitor.maintenance_runner.verified_source_sha", return_value="c" * 40), \
                    patch.object(public_health, "Transport", return_value=fixture), \
                    patch.object(dns_health, "check_dns", return_value=[{"check": "dns-weekly:fixture", "status": "passed"}]), \
                    redirect_stdout(io.StringIO()):
                result = main(["--period", "weekly", "--root", str(root), "--output", str(output)])
                self.assertNotIn("MONITOR_TAT_SECRET_KEY", os.environ)
            receipt = json.loads(output.read_text())
            self.assertEqual(result, 0)
            self.assertEqual(receipt["status"], "passed")
            self.assertTrue(receipt["serverLedgerInspected"])
            self.assertTrue({"server-evidence:before", "server-evidence:after", "internal-links",
                             "dns-weekly:fixture", "project-experiences"} <= {c["check"] for c in receipt["checks"]})
            self.assertNotIn("fake-key", json.dumps(receipt))
            self.assertFalse(any(c["check"].startswith("external") for c in receipt["checks"]))

    def test_monthly_missing_expiry_is_failed_without_fabricated_date(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            output = root / "receipt.json"
            environment = {"PATH": os.environ.get("PATH", ""), "MONITOR_POLICY_JSON": json.dumps(self.policy),
                           "MONITOR_TAT_COMMAND_ID": "cmd-abcdefgh", "MONITOR_TAT_INSTANCE_ID": "lhins-abcdefgh",
                           "MONITOR_TAT_SECRET_ID": "fake-id", "MONITOR_TAT_SECRET_KEY": "fake-key"}
            with patch.dict(os.environ, environment, clear=True), redirect_stdout(io.StringIO()), \
                    patch("ops.monitor.maintenance_runner.verified_source_sha", return_value="c" * 40):
                result = main(["--period", "monthly", "--root", str(root), "--output", str(output),
                               "--monthly-output", str(root / "monthly.json")])
            receipt = json.loads(output.read_text())
            self.assertEqual(result, 1)
            self.assertEqual(receipt["checks"][0]["code"], "MONITOR_EXPIRY")
            self.assertFalse((root / "monthly.json.expiry.json").exists())

    def test_monthly_complete_chain_rechecks_server_after_quality(self):
        fixture = Fixture()
        fixture.certificate["notAfter"] = (datetime.now(timezone.utc) + timedelta(days=90)).strftime(
            "%b %d %H:%M:%S %Y GMT")
        reads, commands = [], []
        class Transport(AuthenticatedFixture):
            def fetch(inner_self):
                reads.append(len(reads))
                value = copy.deepcopy(self.bundle)
                value["observedAtUtc"] = datetime.now(timezone.utc).isoformat()
                return value
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "docs/contracts").mkdir(parents=True)
            (root / ".nvmrc").write_text("24.18.0\n")
            (root / "docs/contracts/project-experiences.json").write_text(json.dumps({
                "kind": "axial_muse_project_experiences", "experiences": [{"status": "planned"}]}))
            report_path = root / "monthly.json"
            def command(args, **_kwargs):
                commands.append(args)
                if "--version" in args:
                    stdout = b"v24.18.0\n"
                elif "rev-parse" in args:
                    stdout = (self.baseline["identity"]["commit_sha"] + "\n").encode()
                else:
                    stdout = b""
                if "scripts/maintenance/monthly-report.mjs" in args:
                    checks = [{"check": "expiry:" + item, "status": "passed"}
                              for item in ("verification", "domain", "instance")]
                    write_receipt(report_path, {"schema": 1, "scope": "local-checkout", "status": "passed",
                                               "checks": checks, "checkCount": 3, "failedCount": 0, "content": []})
                return subprocess.CompletedProcess(args, 0, stdout, b"")
            def runner(period, baseline, reader, **kwargs):
                return run_period(period, baseline, reader, command_runner=command, **kwargs)
            with patch.object(public_health, "Transport", return_value=fixture):
                result = run_maintenance("monthly", Transport(), self.policy, root=root, node="/fixture/node",
                                         expiry=root / "expiry.json", monthly_output=report_path, runner=runner)
            self.assertEqual(result["status"], "passed")
            self.assertEqual(len(reads), 4)
            self.assertEqual(result["checks"][-1]["check"], "monthly-final-evidence")
            self.assertEqual(result["localQualityCommandsExecuted"], 6)
            self.assertTrue(result["serverLedgerInspected"])
            self.assertGreater(len(commands), 6)


if __name__ == "__main__":
    unittest.main()
