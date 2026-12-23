#!/usr/bin/env python3
# Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
# Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
# https://github.com/DanacoOfficial | support@danaco-group.pl
#
# Module:           tools/git-test/git-test.py
# Responsibility:   Entry point of the project verification in a repository: passes the call to the danaco_git_test package (command danaco-git-test).
# Dependencies:     python3 (standard library), danaco_git_test package (this repository or the command danaco-git-test on PATH)
# Author:           Danaco Official
# Version:          2.0.0
# License:          see the LICENSE file or https://www.danaco-group.pl
"""Danaco project verification in the repository: the script passes the call to the danaco_git_test package (the danaco-git-test command) and has no checks of its own.

The package is looked up in this order: the `services/git-test/src` directory of this repository (the repository that develops the package), then the
`danaco-git-test` command on PATH (on a Danaco server it points to the production release of the MCP server). Without the package the script exits with code 2 and an instruction.
Without the `--root` and `--path` options the root is the repository that contains the script. Options and exit codes: `python3 -I tools/git-test/git-test.py --help`."""
from __future__ import annotations

import os
import shutil
import subprocess
import sys

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.realpath(__file__))
REPOSITORY = os.path.dirname(os.path.dirname(HERE))
PACKAGE = "danaco_git_test"
COMMAND = "danaco-git-test"
REPOSITORY_PACKAGE = os.path.join(REPOSITORY, "services", "git-test", "src")
ROOT_OPTIONS = ("--root", "--path")


def holds_package(directory: str) -> bool:
    """Returns true when the directory contains the danaco_git_test package with its command."""
    return os.path.isfile(os.path.join(directory, PACKAGE, "cli.py"))


def with_root(argv: list[str]) -> list[str]:
    """Adds `--root` with the root of the script repository when the call names no directory."""
    if any(item in ROOT_OPTIONS or item.startswith(tuple(option + "=" for option in ROOT_OPTIONS)) for item in argv):
        return argv
    return ["--root", REPOSITORY, *argv]


def run_package(directory: str, argv: list[str]) -> int:
    """Runs the package command from the `directory` directory in this process and returns its exit code."""
    sys.path.insert(0, directory)
    from danaco_git_test.cli import main as git_test

    return git_test(argv)


def main(argv: list[str] | None = None) -> int:
    """The main function passes the arguments to the package and returns its exit code; a missing package gives code 2."""
    arguments = with_root(list(sys.argv[1:] if argv is None else argv))
    if holds_package(REPOSITORY_PACKAGE):
        return run_package(REPOSITORY_PACKAGE, arguments)
    command = shutil.which(COMMAND)
    if command is not None:
        return subprocess.run([command, *arguments], check=False).returncode
    print(f"git-test: the {PACKAGE} package is missing: it is neither in {REPOSITORY_PACKAGE} nor is the {COMMAND} command on PATH; "
          f"add the services/git-test/bin/{COMMAND} launcher of the danaco-code-mcp server release to PATH", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main())

# Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
# Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
# Support: support@danaco-group.pl
