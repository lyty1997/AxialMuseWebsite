"""使用模拟 CLI 验证日志查看进程的缓存权限和清理边界。"""

import json
import os
import signal
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
WRAPPER = ROOT / "scripts/ops/gh_private_logs.py"
FAKE_GH = '''#!/usr/bin/python3
import json, os, pathlib, signal
temp = pathlib.Path(os.environ["TMPDIR"])
cache = temp / "gh-cli-cache"
cache.mkdir(mode=0o755)
log = cache / "synthetic-log"
log.write_text("fixture-only")
mask = os.umask(0o077)
os.umask(mask)
result = {"temp": str(temp), "tempMode": temp.stat().st_mode & 0o777,
          "cacheMode": cache.stat().st_mode & 0o777, "fileMode": log.stat().st_mode & 0o777,
          "mask": mask}
pathlib.Path(os.environ["GH_PRIVACY_TEST_REPORT"]).write_text(json.dumps(result))
if os.environ.get("GH_PRIVACY_TEST_KILL") == "1":
    os.kill(os.getppid(), signal.SIGKILL)
raise SystemExit(int(os.environ.get("GH_PRIVACY_TEST_EXIT", "0")))
'''


class PrivateGhLogTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="gh-log-test-")
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.bin = self.root / "bin"
        self.bin.mkdir()
        gh = self.bin / "gh"
        gh.write_text(FAKE_GH)
        gh.chmod(0o755)
        self.parent = self.root / "tmp"
        self.parent.mkdir(mode=0o755)
        self.report = self.root / "report.json"
        self.env = {**os.environ, "PATH": str(self.bin) + os.pathsep + os.environ["PATH"],
                    "TMPDIR": str(self.parent), "GH_PRIVACY_TEST_REPORT": str(self.report)}

    def invoke(self, *args, wrapper=True, env=None):
        command = [sys.executable, "-B", str(WRAPPER)] if wrapper else [str(self.bin / "gh")]
        return subprocess.run([*command, *args], env=env or self.env, capture_output=True,
                              preexec_fn=lambda: os.umask(0), timeout=15, check=False)

    def test_private_cache_blocks_permissive_caller_umask(self):
        direct = self.invoke("run", "view", "123", "--log", wrapper=False)
        self.assertEqual(direct.returncode, 0)
        insecure = json.loads(self.report.read_text())
        self.assertEqual((insecure["cacheMode"], insecure["fileMode"]), (0o755, 0o666))

        wrapped = self.invoke("run", "view", "123", "--log")
        self.assertEqual(wrapped.returncode, 0)
        secure = json.loads(self.report.read_text())
        self.assertEqual((secure["tempMode"], secure["cacheMode"], secure["fileMode"], secure["mask"]),
                         (0o700, 0o700, 0o600, 0o077))
        self.assertFalse(Path(secure["temp"]).exists())
        # 原先由外部进程创建的缓存不属于入口，不得被清理。
        self.assertTrue((self.parent / "gh-cli-cache/synthetic-log").is_file())

    def test_failure_cleans_private_cache_and_preserves_exit_status(self):
        result = self.invoke("run", "view", "123", "--log-failed",
                             env={**self.env, "GH_PRIVACY_TEST_EXIT": "9"})
        self.assertEqual(result.returncode, 9)
        self.assertFalse(Path(json.loads(self.report.read_text())["temp"]).exists())

    def test_forced_termination_leaves_only_private_cache(self):
        result = self.invoke("run", "view", "123", "--log",
                             env={**self.env, "GH_PRIVACY_TEST_KILL": "1"})
        self.assertEqual(result.returncode, -signal.SIGKILL)
        report = json.loads(self.report.read_text())
        directory = Path(report["temp"])
        self.assertTrue(directory.is_dir())
        self.assertEqual(stat.S_IMODE(directory.stat().st_mode), 0o700)
        self.assertEqual(stat.S_IMODE((directory / "gh-cli-cache/synthetic-log").stat().st_mode), 0o600)

    def test_other_commands_are_rejected_before_executing_cli(self):
        result = self.invoke("run", "view", "123")
        self.assertEqual(result.returncode, 2)
        self.assertFalse(self.report.exists())


if __name__ == "__main__":
    unittest.main()
