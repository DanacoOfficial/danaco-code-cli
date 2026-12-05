#!/usr/bin/env python3
# Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
# Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
# https://github.com/DanacoOfficial | support@danaco-group.pl
#
# Module:           tools/ci/stamp-headers.py
# Responsibility:   Uzupełnia nagłówki i stopki plików poleceniem tools/standard/add-headers.py, stemplując pole Version wersją z package.json i bieżącą datą (UTC).
# Dependencies:     python3 (standard library only), tools/standard/add-headers.py, package.json
# Author:           Danaco Official
# Version:          1.1.0, 2026-12-05
# License:          see the LICENSE file or https://www.danaco-group.pl
"""Stemplowanie nagłówków: wersja pochodzi z `package.json`, rok i data z zegara UTC; argumenty (pliki, `--write`) są przekazywane do narzędzia."""
from __future__ import annotations

import json
import os
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.realpath(__file__))))


def main(argv: list[str]) -> int:
    """Uruchamia add-headers.py z wersją z package.json; zwraca jego kod wyjścia."""
    with open(os.path.join(ROOT, "package.json"), encoding="utf-8") as stream:
        version = json.load(stream)["version"]
    moment = time.gmtime()
    command = [
        sys.executable, "-I", os.path.join(ROOT, "tools", "standard", "add-headers.py"),
        "--root", ROOT, "--version", version, "--year", str(moment.tm_year), "--date", time.strftime("%Y-%m-%d", moment), *argv,
    ]
    return subprocess.run(command, check=False).returncode


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

# Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
# Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
# Support: support@danaco-group.pl
