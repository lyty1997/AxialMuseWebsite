"""受控监测故障必须真实穿过公网检查，并始终保留模拟标识。"""

import copy
import errno
import io
import json
import os
import socket
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import Mock, patch

from ops.monitor.maintenance_runner import main, public_receipt
from ops.monitor.network_drill import NetworkDrill, requested, validate_context
from ops.monitor.public_health import HealthError, sample
import test_maintenance_runner as maintenance_fixtures
from test_public_health import Fixture, NOW


class Firewall:
    def __init__(self):
        self.rules = set()
        self.calls = []
        self.add_then_fail = False
        self.fail_delete = False

    def __call__(self, args):
        self.calls.append(args)
        operation = args[0]
        if operation == "-S":
            return 0
        rule = tuple(args[3:] if operation == "-I" else args[2:])
        if operation == "-C":
            return 0 if rule in self.rules else 1
        if operation == "-I":
            self.rules.add(rule)
            return 1 if self.add_then_fail else 0
        if operation == "-D":
            if self.fail_delete:
                return 1
            self.rules.remove(rule)
            return 0
        raise AssertionError(args)


class NetworkDrillTests(unittest.TestCase):
    def setUp(self):
        self.fixture = Fixture()
        self.firewall = Firewall()
        fixture, firewall = self.fixture, self.firewall

        class Transport:
            def addresses(self, host):
                return fixture.addresses(host)

            def request(self, secure, host, path, host_header=None):
                if secure and firewall.rules:
                    raise ConnectionRefusedError(errno.ECONNREFUSED, "fixture rejection")
                return fixture.request(secure, host, path, host_header)

        self.transport = Transport()
        self.resolver = lambda *_args: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("192.0.2.10", 443))]
        self.sampler = lambda baseline: sample(baseline, self.transport, now=NOW)

        def connect(_target, *, timeout):
            self.assertEqual(timeout, 3)
            if firewall.rules:
                raise ConnectionRefusedError(errno.ECONNREFUSED, "fixture rejection")
            return Mock()

        self.connect = connect
        self.drill = self.make_drill()
        self.context = {"GITHUB_ACTIONS": "true", "RUNNER_ENVIRONMENT": "github-hosted", "RUNNER_OS": "Linux",
                        "GITHUB_REPOSITORY": "lyty1997/AxialMuseWebsite", "GITHUB_REF": "refs/heads/main",
                        "GITHUB_EVENT_NAME": "workflow_dispatch", "GITHUB_RUN_ID": "123", "GITHUB_RUN_ATTEMPT": "1"}

    def make_drill(self, **changes):
        options = {"sampler": self.sampler, "resolve": self.resolver,
                   "execute": self.firewall, "connect": self.connect}
        options.update(changes)
        return NetworkDrill("123", "1", **options)

    def test_default_disabled_and_only_manual_main_daily_hosted_context_is_accepted(self):
        for value in (None, "", "0"):
            self.assertFalse(requested(value))
        self.assertTrue(requested("1"))
        with self.assertRaisesRegex(HealthError, "MONITOR_NETWORK_DRILL_CONTEXT"):
            requested("true")
        self.assertEqual(validate_context(self.context, "daily"), ("123", "1"))
        for key, bad in (("GITHUB_ACTIONS", "false"), ("RUNNER_ENVIRONMENT", "self-hosted"),
                         ("RUNNER_OS", "Windows"), ("GITHUB_REPOSITORY", "other/repo"),
                         ("GITHUB_REF", "refs/heads/dev"), ("GITHUB_EVENT_NAME", "schedule"),
                         ("GITHUB_RUN_ID", "0"), ("GITHUB_RUN_ATTEMPT", "1;secret")):
            with self.subTest(key=key), self.assertRaisesRegex(HealthError, "MONITOR_NETWORK_DRILL_CONTEXT"):
                validate_context({**self.context, key: bad}, "daily")
        with self.assertRaisesRegex(HealthError, "MONITOR_NETWORK_DRILL_CONTEXT"):
            validate_context(self.context, "weekly")

    def test_three_real_sample_calls_propagate_the_block_and_restore_rules(self):
        result = self.drill.probe(self.fixture.baseline)
        self.assertEqual(result["status"], "failed")
        self.assertIn({"check": "payload:/", "status": "failed", "code": "HEALTH_CHECK_FAILED"}, result["checks"])
        self.assertEqual(self.firewall.rules, set())
        self.assertEqual(sum(call[0] == "-I" for call in self.firewall.calls), 1)
        self.assertEqual(sum(call[0] == "-D" for call in self.firewall.calls), 1)
        with self.assertRaisesRegex(HealthError, "MONITOR_NETWORK_DRILL_CONTEXT"):
            self.drill.probe(self.fixture.baseline)

    def test_address_drift_and_ipv6_stop_before_rule_installation(self):
        for response in (
            [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("192.0.2.11", 443))],
            [(socket.AF_INET6, socket.SOCK_STREAM, 6, "", ("2001:db8::1", 443, 0, 0))],
            [],
        ):
            with self.subTest(response=response), self.assertRaisesRegex(HealthError, "MONITOR_NETWORK_DRILL_ADDRESS"):
                self.make_drill(resolve=lambda *_args: response).probe(self.fixture.baseline)
            self.assertEqual(self.firewall.rules, set())
            self.assertFalse(any(call[0] == "-I" for call in self.firewall.calls))

    def test_partial_install_failure_and_failed_sample_clean_up_own_rule(self):
        self.firewall.add_then_fail = True
        with self.assertRaisesRegex(HealthError, "MONITOR_NETWORK_DRILL_RULE"):
            self.drill.probe(self.fixture.baseline)
        self.assertFalse(self.firewall.rules)
        self.firewall.add_then_fail = False
        calls = 0

        def broken(baseline):
            nonlocal calls
            calls += 1
            if calls == 2:
                raise RuntimeError("sample failed")
            return self.sampler(baseline)

        with self.assertRaisesRegex(RuntimeError, "sample failed"):
            self.make_drill(sampler=broken).probe(self.fixture.baseline)
        self.assertFalse(self.firewall.rules)

        calls = 0

        def terminated(baseline):
            nonlocal calls
            calls += 1
            if calls == 2:
                raise SystemExit(143)
            return self.sampler(baseline)

        with self.assertRaises(SystemExit):
            self.make_drill(sampler=terminated).probe(self.fixture.baseline)
        self.assertFalse(self.firewall.rules)

    def test_existing_identical_rule_is_not_removed(self):
        existing = ("-d", "192.0.2.10", "-p", "tcp", "--dport", "443", "-m", "comment", "--comment",
                    "axialmuse-123-1", "-j", "REJECT")
        self.firewall.rules.add(existing)
        candidate = self.make_drill(sampler=lambda baseline: sample(baseline, self.fixture, now=NOW))
        with self.assertRaisesRegex(HealthError, "MONITOR_NETWORK_DRILL_RULE_EXISTS"):
            candidate.probe(self.fixture.baseline)
        self.assertEqual(self.firewall.rules, {existing})
        self.assertFalse(any(call[0] == "-D" for call in self.firewall.calls))

    def test_cleanup_failure_and_unrelated_failures_are_inconclusive(self):
        self.firewall.fail_delete = True
        with self.assertRaisesRegex(HealthError, "MONITOR_NETWORK_DRILL_CLEANUP"):
            self.drill.probe(self.fixture.baseline)
        self.assertEqual(self.drill.evidence({})["status"], "inconclusive")
        self.firewall.rules.clear()
        self.firewall.fail_delete = False
        calls = 0

        def unrelated(baseline):
            nonlocal calls
            calls += 1
            result = self.sampler(baseline)
            if calls == 2:
                target = next(x for x in result["checks"] if x["check"] == "unknown-host:0")
                target.update(status="failed", code="HEALTH_CHECK_FAILED")
                result["failedCount"] += 1
            return result

        candidate = self.make_drill(sampler=unrelated)
        with self.assertRaisesRegex(HealthError, "MONITOR_NETWORK_DRILL_RESULT"):
            candidate.probe(self.fixture.baseline)
        self.assertFalse(self.firewall.rules)
        self.assertEqual(candidate.evidence({})["status"], "inconclusive")

    def test_unblocked_connection_or_unhealthy_before_after_is_not_evidence(self):
        candidate = self.make_drill(connect=lambda *_args, **_kwargs: Mock())
        with self.assertRaisesRegex(HealthError, "MONITOR_NETWORK_DRILL_BLOCK"):
            candidate.probe(self.fixture.baseline)
        self.assertFalse(self.firewall.rules)
        for failed_call in (1, 3):
            calls = 0

            def unhealthy(baseline):
                nonlocal calls
                calls += 1
                result = self.sampler(baseline)
                if calls == failed_call:
                    result["status"] = "failed"
                    result["checks"][0].update(status="failed", code="HEALTH_DNS")
                    result["failedCount"] += 1
                return result

            candidate = self.make_drill(sampler=unhealthy)
            with self.subTest(failed_call=failed_call), self.assertRaisesRegex(HealthError, "MONITOR_NETWORK_DRILL_RESULT"):
                candidate.probe(self.fixture.baseline)
            self.assertFalse(self.firewall.rules)
            self.assertEqual(candidate.evidence({})["status"], "inconclusive")

    def run_main(self, *, context=None, option="1", period="daily", drift_after=False):
        fixture = maintenance_fixtures.MaintenanceRunnerTests()
        fixture.setUp()
        fixture.baseline = self.fixture.baseline
        fixture.policy = {key: fixture.baseline[key] for key in ("schema", "csp", "hsts", "addressDigest",
                                                                  "minimumCertificateDays")}
        fixture.snapshot["identity"] = fixture.baseline["identity"]
        fixture.snapshot["ledgerSha256"] = fixture.baseline["ledgerSha256"]
        fixture.snapshot["publishedRoutes"] = fixture.baseline["pages"]
        fixture.bundle["snapshot"] = fixture.snapshot
        fixture.bundle["release"] = {key: fixture.baseline[key] for key in ("files", "pages", "rules")}
        reads = 0

        class Tat(maintenance_fixtures.AuthenticatedFixture):
            def fetch(_self):
                nonlocal reads
                reads += 1
                if drift_after and reads == 3:
                    changed = copy.deepcopy(fixture.bundle)
                    changed["snapshot"]["ledgerHistoryEntries"] += 1
                    return changed
                return fixture.bundle

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            registry = root / "docs/contracts/project-experiences.json"
            registry.parent.mkdir(parents=True)
            registry.write_text(json.dumps({"kind": "axial_muse_project_experiences", "experiences": []}))
            output = root / "receipt.json"
            environment = {**(context or self.context), "MONITOR_NETWORK_DRILL": option,
                           "MONITOR_POLICY_JSON": json.dumps(fixture.policy), "MONITOR_TAT_SECRET_ID": "fake-id",
                           "MONITOR_TAT_SECRET_KEY": "fake-key", "MONITOR_TAT_COMMAND_ID": "cmd-abcdefgh",
                           "MONITOR_TAT_INSTANCE_ID": "lhins-abcdefgh"}
            with patch.dict(os.environ, environment, clear=True), \
                    patch("ops.monitor.maintenance_runner.TatTransport", return_value=Tat()) as tat, \
                    patch("ops.monitor.maintenance_runner.verified_source_sha", return_value="a" * 40), \
                    patch("ops.monitor.maintenance_runner.NetworkDrill", return_value=self.drill), \
                    redirect_stdout(io.StringIO()):
                result = main(["--period", period, "--root", str(root), "--output", str(output)])
            receipt = json.loads(output.read_text())
            self.assertNotIn("fake-key", json.dumps(receipt))
            return result, receipt, tat.call_count

    def test_main_receipt_binds_failure_to_simulation_and_authenticated_reads(self):
        result, receipt, calls = self.run_main()
        self.assertEqual((result, calls, receipt["status"]), (1, 1, "failed"))
        self.assertEqual(receipt["networkDrill"]["status"], "verified")
        self.assertEqual(receipt["networkDrill"]["runId"], "123")
        self.assertEqual([value["phase"] for value in receipt["serverReadEvidence"]], ["bootstrap", "before", "after"])
        self.assertFalse(self.firewall.rules)

        for mutation in ("identity", "snapshot", "root", "count", "extra", "source", "production", "total"):
            changed = copy.deepcopy(receipt)
            if mutation == "identity":
                changed["networkDrill"]["runId"] = "123;secret"
            elif mutation == "snapshot":
                changed["serverLedgerInspected"] = False
            elif mutation == "root":
                next(x for x in changed["checks"] if x["check"] == "payload:/")["status"] = "passed"
            elif mutation == "count":
                changed["networkDrill"]["blockedFailedCount"] += 1
            elif mutation == "source":
                changed["workflowSourceSha"] = None
            elif mutation == "production":
                changed["productionMutationsPerformed"] = True
            elif mutation == "total":
                changed["failedCount"] += 1
            else:
                changed["networkDrill"]["private"] = "secret"
            with self.subTest(mutation=mutation), self.assertRaises(HealthError):
                public_receipt(changed)

    def test_invalid_context_fails_before_tat_and_is_marked_inconclusive(self):
        result, receipt, calls = self.run_main(context={**self.context, "GITHUB_EVENT_NAME": "schedule"})
        self.assertEqual((result, calls, receipt["networkDrill"]["status"]), (1, 0, "inconclusive"))
        self.assertEqual(receipt["checks"][0]["code"], "MONITOR_NETWORK_DRILL_CONTEXT")
        self.assertEqual(self.firewall.calls, [])

    def test_post_drill_server_drift_keeps_simulation_inconclusive(self):
        result, receipt, calls = self.run_main(drift_after=True)
        self.assertEqual((result, calls, receipt["networkDrill"]["status"]), (1, 1, "inconclusive"))
        self.assertEqual(next(x for x in receipt["checks"] if x["check"] == "server-evidence:after")["code"],
                         "MONITOR_SNAPSHOT_DRIFT")
        self.assertFalse(self.firewall.rules)

    def test_normal_cli_does_not_construct_a_drill(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "receipt.json"
            environment = {**self.context, "GITHUB_EVENT_NAME": "schedule", "MONITOR_NETWORK_DRILL": "0",
                           "MONITOR_POLICY_JSON": "{}", "MONITOR_TAT_SECRET_ID": "fake-id",
                           "MONITOR_TAT_SECRET_KEY": "fake-key", "MONITOR_TAT_COMMAND_ID": "cmd-abcdefgh",
                           "MONITOR_TAT_INSTANCE_ID": "lhins-abcdefgh"}
            with patch.dict(os.environ, environment, clear=True), \
                    patch("ops.monitor.maintenance_runner.TatTransport"), \
                    patch("ops.monitor.maintenance_runner.verified_source_sha", return_value="a" * 40), \
                    patch("ops.monitor.maintenance_runner.NetworkDrill") as create_drill, \
                    patch("ops.monitor.maintenance_runner.run_maintenance", return_value={
                        "period": "daily", "checks": [], "productionMutationsPerformed": False,
                        "localQualityCommandsExecuted": 0, "serverLedgerInspected": False,
                    }), redirect_stdout(io.StringIO()):
                result = main(["--period", "daily", "--root", directory, "--output", str(output)])
            self.assertEqual(result, 0)
            self.assertNotIn("networkDrill", json.loads(output.read_text()))
            create_drill.assert_not_called()
            self.assertEqual(self.firewall.calls, [])


if __name__ == "__main__":
    unittest.main()
