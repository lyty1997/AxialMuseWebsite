"""已认证 TAT 终态失败的最小异常载体。"""

from ops.monitor.public_health import HealthError


TERMINAL_FAILURE_STATES = frozenset(("DELIVER_FAILED", "START_FAILED", "FAILED", "TIMEOUT", "TASK_TIMEOUT",
                                     "CANCELLED", "TERMINATED"))


def terminal_exit_valid(state, value):
    return ((value is None or type(value) is int and -(2 ** 31) <= value < 2 ** 31)
            and (state != "FAILED" or value != 0))


class TatTerminalError(HealthError):
    def __init__(self, evidence):
        super().__init__("MONITOR_TAT_TERMINAL")
        self.evidence = evidence
        self.diagnostic = None
