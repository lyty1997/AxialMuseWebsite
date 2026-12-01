#!/usr/bin/env python3
"""以进程私有临时目录查看 GitHub Actions 日志。"""

import os
import stat
import subprocess
import sys
import tempfile
from pathlib import Path


def main(arguments):
    if arguments[:2] != ["run", "view"] or not any(value in ("--log", "--log-failed") for value in arguments):
        print("仅支持 gh run view 的 --log 或 --log-failed。", file=sys.stderr)
        return 2
    previous_mask = os.umask(0o077)
    try:
        with tempfile.TemporaryDirectory(prefix="axialmuse-gh-logs-") as directory:
            metadata = Path(directory).lstat()
            if not stat.S_ISDIR(metadata.st_mode) or metadata.st_uid != os.getuid() \
                    or stat.S_IMODE(metadata.st_mode) != 0o700:
                print("私有临时目录校验失败。", file=sys.stderr)
                return 1
            environment = os.environ.copy()
            environment.update(TMPDIR=directory, TMP=directory, TEMP=directory)
            try:
                result = subprocess.run(["gh", *arguments], env=environment, check=False)
            except FileNotFoundError:
                print("未找到 GitHub CLI。", file=sys.stderr)
                return 127
            return result.returncode if result.returncode >= 0 else 128 - result.returncode
    finally:
        os.umask(previous_mask)


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
