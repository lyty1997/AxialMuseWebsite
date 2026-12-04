"""仅限托管 runner 的站点 HTTPS 受控拒绝；真实监测仍产生失败回执。"""

import contextlib
import errno
import ipaddress
import os
import re
import signal
import socket

from ops.monitor.bounded_process import run_process
from ops.monitor.public_health import HOSTS, address_digest, canonical, digest, require, sample, validate_baseline


MODE = "monitor-egress-https-reject"
RUN_NUMBER = re.compile(r"[1-9][0-9]{0,19}\Z")


def requested(value):
    require(value in (None, "", "0", "1"), "MONITOR_NETWORK_DRILL_CONTEXT")
    return value == "1"


def identifiers(environment):
    return tuple(value if isinstance(value, str) and RUN_NUMBER.fullmatch(value) else None
                 for value in (environment.get("GITHUB_RUN_ID"), environment.get("GITHUB_RUN_ATTEMPT")))


def validate_context(environment, period):
    run_id, attempt = identifiers(environment)
    require(environment.get("GITHUB_ACTIONS") == "true"
            and environment.get("RUNNER_ENVIRONMENT") == "github-hosted"
            and environment.get("RUNNER_OS") == "Linux"
            and environment.get("GITHUB_REPOSITORY") == "lyty1997/AxialMuseWebsite"
            and environment.get("GITHUB_REF") == "refs/heads/main"
            and environment.get("GITHUB_EVENT_NAME") == "workflow_dispatch"
            and period == "daily" and run_id is not None and attempt is not None,
            "MONITOR_NETWORK_DRILL_CONTEXT")
    return run_id, attempt


def command(arguments):
    prefix = [] if os.geteuid() == 0 else ["/usr/bin/sudo", "-n"]
    result = run_process([*prefix, "/usr/sbin/iptables", "-w", "5", *arguments], timeout=10,
                         output_limit=8192, env={"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C"})
    return result.returncode


def resolved_targets(baseline, *, resolve=socket.getaddrinfo):
    targets = set()
    for host in HOSTS:
        addresses = set()
        for family, _kind, _protocol, _name, sockaddr in resolve(host, 443, socket.AF_UNSPEC, socket.SOCK_STREAM):
            require(family == socket.AF_INET, "MONITOR_NETWORK_DRILL_ADDRESS")
            addresses.add(str(ipaddress.IPv4Address(sockaddr[0])))
        require(0 < len(addresses) <= 16 and address_digest(addresses) == baseline["addressDigest"],
                "MONITOR_NETWORK_DRILL_ADDRESS")
        targets.update(addresses)
    require(0 < len(targets) <= 16, "MONITOR_NETWORK_DRILL_ADDRESS")
    return sorted(targets)


def rule_exists(rule, *, execute=command):
    # -C 返回 1 可能是权限错误；先确认同一命令可读取 OUTPUT 链。
    require(execute(["-S", "OUTPUT"]) == 0, "MONITOR_NETWORK_DRILL_RULE")
    result = execute(["-C", "OUTPUT", *rule])
    require(result in (0, 1), "MONITOR_NETWORK_DRILL_RULE")
    return result == 0


@contextlib.contextmanager
def reject_targets(targets, run_id, attempt, *, execute=command):
    rules = [["-d", address, "-p", "tcp", "--dport", "443", "-m", "comment", "--comment",
              f"axialmuse-{run_id}-{attempt}", "-j", "REJECT"] for address in targets]
    attempted = []
    try:
        for rule in rules:
            require(not rule_exists(rule, execute=execute), "MONITOR_NETWORK_DRILL_RULE_EXISTS")
            # 命令异常也可能发生在规则已写入之后，因此先登记待清除对象。
            attempted.append(rule)
            require(execute(["-I", "OUTPUT", "1", *rule]) == 0 and rule_exists(rule, execute=execute),
                    "MONITOR_NETWORK_DRILL_RULE")
        yield
    finally:
        cleanup_failed = False
        for rule in reversed(attempted):
            try:
                if rule_exists(rule, execute=execute):
                    require(execute(["-D", "OUTPUT", *rule]) == 0, "MONITOR_NETWORK_DRILL_CLEANUP")
                require(not rule_exists(rule, execute=execute), "MONITOR_NETWORK_DRILL_CLEANUP")
            except Exception:
                cleanup_failed = True
        require(not cleanup_failed, "MONITOR_NETWORK_DRILL_CLEANUP")


def blocked(targets, *, connect=socket.create_connection):
    for address in targets:
        try:
            connection = connect((address, 443), timeout=3)
        except OSError as error:
            require(error.errno in (errno.ECONNREFUSED, errno.EHOSTUNREACH, errno.ENETUNREACH),
                    "MONITOR_NETWORK_DRILL_BLOCK")
        else:
            connection.close()
            require(False, "MONITOR_NETWORK_DRILL_BLOCK")


def sample_valid(result, baseline, expected_status):
    require(isinstance(result, dict) and result.get("identity") == baseline["identity"]
            and result.get("baselineSha256") == digest(canonical(baseline))
            and result.get("serverLedgerInspected") is False
            and isinstance(result.get("checks"), list), "MONITOR_NETWORK_DRILL_RESULT")
    checks = result["checks"]
    require(all(isinstance(item, dict) and isinstance(item.get("check"), str)
                and item.get("status") in ("passed", "failed") for item in checks),
            "MONITOR_NETWORK_DRILL_RESULT")
    failures = sum(item["status"] == "failed" for item in checks)
    require(checks and type(result.get("checkCount")) is int and type(result.get("failedCount")) is int
            and result.get("status") == expected_status and result.get("checkCount") == len(checks)
            and result.get("failedCount") == failures and bool(failures) == (expected_status == "failed")
            and len({item["check"] for item in checks}) == len(checks), "MONITOR_NETWORK_DRILL_RESULT")
    return checks


def verify_blocked_checks(checks):
    for item in checks:
        name = item["check"]
        if name.startswith(("payload:", "redirect:1:", "hidden:")) or name in ("robots", "unknown-host:1"):
            expected = "HEALTH_CHECK_FAILED"
        elif name.startswith("page:"):
            expected = "HEALTH_PAGE_MISSING"
        elif name == "sitemap":
            expected = "HEALTH_SITEMAP_MISSING"
        else:
            expected = None
        require((item["status"] == "passed" and "code" not in item) if expected is None
                else (item["status"] == "failed" and item.get("code") == expected),
                "MONITOR_NETWORK_DRILL_RESULT")
    names = {item["check"] for item in checks}
    require({"payload:/", *("dns:" + host for host in HOSTS)} <= names, "MONITOR_NETWORK_DRILL_RESULT")


def signal_exit(_signum, _frame):
    raise SystemExit(143)


class NetworkDrill:
    def __init__(self, run_id, attempt, *, sampler=sample, resolve=socket.getaddrinfo,
                 execute=command, connect=socket.create_connection):
        require(isinstance(run_id, str) and RUN_NUMBER.fullmatch(run_id)
                and isinstance(attempt, str) and RUN_NUMBER.fullmatch(attempt), "MONITOR_NETWORK_DRILL_CONTEXT")
        self.run_id, self.attempt = run_id, attempt
        self.sampler, self.resolve, self.execute, self.connect = sampler, resolve, execute, connect
        self.result = None
        self.used = False

    def probe(self, baseline, **options):
        require(not self.used and not options, "MONITOR_NETWORK_DRILL_CONTEXT")
        self.used = True
        validate_baseline(baseline)
        before = self.sampler(baseline)
        before_checks = sample_valid(before, baseline, "passed")
        targets = resolved_targets(baseline, resolve=self.resolve)
        # SIGTERM 属于可处理终止；SIGKILL 和机器失效由托管 runner 生命周期兜底。
        old_term = signal.signal(signal.SIGTERM, signal_exit)
        try:
            with reject_targets(targets, self.run_id, self.attempt, execute=self.execute):
                blocked(targets, connect=self.connect)
                failed = self.sampler(baseline)
        finally:
            signal.signal(signal.SIGTERM, old_term)
        failed_checks = sample_valid(failed, baseline, "failed")
        verify_blocked_checks(failed_checks)
        after = self.sampler(baseline)
        after_checks = sample_valid(after, baseline, "passed")
        require([c["check"] for c in before_checks] == [c["check"] for c in failed_checks]
                == [c["check"] for c in after_checks], "MONITOR_NETWORK_DRILL_RESULT")
        self.result = {"baselineSha256": failed["baselineSha256"], "checks": failed_checks,
                       "beforeCheckCount": len(before_checks), "afterCheckCount": len(after_checks)}
        return failed

    def evidence(self, receipt):
        result = {"schema": 1, "mode": MODE, "status": "inconclusive",
                  "runId": self.run_id, "runAttempt": self.attempt}
        if self.result is None:
            return result
        checks = self.result["checks"]
        outer = receipt.get("checks", [])
        complete = (receipt.get("status") == "failed" and receipt.get("serverLedgerInspected") is True
                    and receipt.get("baselineSha256") == self.result["baselineSha256"]
                    and isinstance(receipt.get("workflowSourceSha"), str)
                    and re.fullmatch(r"[0-9a-f]{40}", receipt["workflowSourceSha"])
                    and len(outer) == len(checks) + 3
                    and type(receipt.get("checkCount")) is int and receipt["checkCount"] == len(outer)
                    and type(receipt.get("failedCount")) is int
                    and receipt["failedCount"] == sum(item["status"] == "failed" for item in checks)
                    and receipt.get("productionMutationsPerformed") is False
                    and type(receipt.get("localQualityCommandsExecuted")) is int
                    and receipt["localQualityCommandsExecuted"] == 0
                    and outer[0] == {"check": "server-evidence:before", "status": "passed"}
                    and outer[1:1 + len(checks)] == checks
                    and outer[-2:] == [{"check": "server-evidence:after", "status": "passed"},
                                      {"check": "project-experiences", "status": "passed"}]
                    and [x.get("phase") for x in receipt.get("serverReadEvidence", [])]
                    == ["bootstrap", "before", "after"]
                    and not receipt.get("resourceObservations") and not receipt.get("drillObservations")
                    and not receipt.get("terminalTaskEvidence"))
        if complete:
            result.update(status="verified", baselineSha256=self.result["baselineSha256"],
                          beforeCheckCount=self.result["beforeCheckCount"], blockedCheckCount=len(checks),
                          blockedFailedCount=sum(c["status"] == "failed" for c in checks),
                          afterCheckCount=self.result["afterCheckCount"])
        return result


def validate_public_evidence(value, receipt):
    base = {"schema", "mode", "status", "runId", "runAttempt"}
    verified = {"baselineSha256", "beforeCheckCount", "blockedCheckCount", "blockedFailedCount", "afterCheckCount"}
    require(isinstance(value, dict) and type(value.get("schema")) is int and value["schema"] == 1
            and value.get("mode") == MODE and value.get("status") in ("verified", "inconclusive")
            and set(value) == (base | verified if value["status"] == "verified" else base),
            "MONITOR_NETWORK_DRILL_RECEIPT")
    for key in ("runId", "runAttempt"):
        require(value[key] is None or isinstance(value[key], str) and RUN_NUMBER.fullmatch(value[key]),
                "MONITOR_NETWORK_DRILL_RECEIPT")
    if value["status"] == "inconclusive":
        return
    checks = receipt.get("checks")
    count = value["blockedCheckCount"]
    require(value["runId"] is not None and value["runAttempt"] is not None
            and receipt.get("period") == "daily" and receipt.get("status") == "failed"
            and receipt.get("serverLedgerInspected") is True
            and isinstance(receipt.get("workflowSourceSha"), str)
            and re.fullmatch(r"[0-9a-f]{40}", receipt["workflowSourceSha"])
            and value["baselineSha256"] == receipt.get("baselineSha256")
            and isinstance(value["baselineSha256"], str)
            and re.fullmatch(r"[0-9a-f]{64}", value["baselineSha256"])
            and all(type(value[key]) is int for key in verified - {"baselineSha256"})
            and 0 < value["blockedFailedCount"] <= count
            and value["beforeCheckCount"] == count == value["afterCheckCount"]
            and isinstance(checks, list) and len(checks) == count + 3
            and type(receipt.get("checkCount")) is int and receipt["checkCount"] == len(checks)
            and type(receipt.get("failedCount")) is int and receipt["failedCount"] == value["blockedFailedCount"]
            and receipt.get("productionMutationsPerformed") is False
            and type(receipt.get("localQualityCommandsExecuted")) is int
            and receipt["localQualityCommandsExecuted"] == 0
            and checks[0] == {"check": "server-evidence:before", "status": "passed"}
            and checks[-2:] == [{"check": "server-evidence:after", "status": "passed"},
                                {"check": "project-experiences", "status": "passed"}]
            and value["blockedFailedCount"] == sum(item.get("status") == "failed" for item in checks[1:-2])
            and [item.get("phase") for item in receipt.get("serverReadEvidence", [])]
            == ["bootstrap", "before", "after"]
            and not receipt.get("resourceObservations") and not receipt.get("drillObservations")
            and not receipt.get("terminalTaskEvidence"), "MONITOR_NETWORK_DRILL_RECEIPT")
    verify_blocked_checks(checks[1:-2])
