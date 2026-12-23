#!/usr/bin/env python3
# Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
# Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
# https://github.com/DanacoOfficial | support@danaco-group.pl
#
# Module:           tools/standard/add-headers.py
# Responsibility:   Adds the producer header and footer to tracked files that lack them (preview and write modes).
# Dependencies:     git, python3 (standard library only), tools/standard/check-project-standard.py
# Author:           Danaco Official
# Version:          1.0.0
# License:          see the LICENSE file or https://www.danaco-group.pl
"""Adding the producer headers and footers to the repository files.

The tool uses the same rules as the `headers.required` check of `check-project-standard.py`. Without the `--write` option it only prints the plan of changes
(preview). With the `--write` option it adds the missing header (three lines of the legal notice and the fields Module, Responsibility, Dependencies, Author,
Version, License) and the footer (three comment lines) in the comment syntax of the file type. It does not change files with a foreign legal notice and reports them
for manual correction. The Responsibility field gets a generic description that the author of the change should refine. Exit codes: 0 no files to
complete, 1 there are files to complete (preview) or files for manual correction, 2 invocation error.
"""
from __future__ import annotations

import argparse
import importlib.util
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.realpath(__file__))
sys.dont_write_bytecode = True
SPEC = importlib.util.spec_from_file_location("check_project_standard", os.path.join(HERE, "check-project-standard.py"))
standard = importlib.util.module_from_spec(SPEC)
sys.modules["check_project_standard"] = standard
SPEC.loader.exec_module(standard)

CODE_EXTENSIONS = {".py", ".sh", ".bash", ".js", ".mjs", ".cjs", ".ts", ".mts", ".cts", ".jsx", ".tsx", ".go", ".rs", ".c", ".h", ".cpp", ".java", ".kt", ".swift", ".php", ".sql", ".lua", ".ps1", ".rb"}
YEAR_PLACEHOLDER = "@" * 2 + "YEAR" + "@" * 2


def responsibility(path: str) -> str:
    """Returns a generic description of the file responsibility by its type; the author of the change should refine it."""
    name = os.path.basename(path)
    extension = os.path.splitext(name)[1].lower()
    if extension == ".md":
        return f"Documents {name}."
    if extension in CODE_EXTENSIONS:
        return f"Implements {os.path.splitext(name)[0]}."
    return f"Configures {name}."


def notice_lines(year: str) -> list[str]:
    """Returns the three lines of the legal notice of the header."""
    return [f"Copyright (c) {year} Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.", standard.HEADER_LICENSE, standard.HEADER_CONTACT]


def field_lines(path: str, version: str) -> list[str]:
    """Returns the lines of the header fields: an empty comment and six fields."""
    values = [("Module", path), ("Responsibility", responsibility(path)), ("Dependencies", "none"), ("Author", "Danaco Official"), ("Version", version),
              ("License", "see the LICENSE file or https://www.danaco-group.pl")]
    return [""] + [f"{name + ':':<18}{value}" for name, value in values]


def wrap(lines: list[str], syntax: tuple[str, str]) -> list[str]:
    """Wraps the content in single-line comments of the file type syntax; an empty content line gives an empty comment."""
    empty = syntax[0].rstrip() + (" " + syntax[1].lstrip() if syntax[1] else "")
    return [f"{syntax[0]}{text}{syntax[1]}" if text else empty for text in lines]


def plan(path: str, text: str, year: str, version: str, allow_placeholder: bool) -> tuple[str | None, list[str]]:
    """Returns the new file content (None when a change is impossible or unnecessary) and the description of the changes; the description `manual` marks a file to correct."""
    syntax = standard.comment_syntax(path)
    lines = text.splitlines()
    if syntax is None or not text.strip() or standard.is_generated_text(lines):
        return None, []
    problems = header_problems_for(path, text, allow_placeholder)
    if not problems:
        return None, []
    newline = "\r\n" if "\r\n" in text else "\n"
    start = standard.header_start(path, lines)
    notice_ok = not any(item.startswith("missing producer header") for item in problems)
    changes: list[str] = []
    if not notice_ok:
        first = standard.comment_body(lines[start], syntax) if start < len(lines) else None
        if first is not None and first.startswith("Copyright"):
            return None, ["manual: the file has a foreign or incomplete legal notice"]
        header = wrap(notice_lines(year) + field_lines(path, version), syntax)
        if path.lower().endswith(standard.ASTRO_EXTENSION) and start == 0:
            header = ["---"] + header + ["---"]
        lines[start:start] = header + [""]
        changes.append("header")
    elif any(item.startswith("header fields missing") for item in problems):
        lines[start + 3:start + 3] = wrap(field_lines(path, version), syntax)
        changes.append("header fields")
    if any(item.startswith("missing producer footer") for item in problems):
        footer = wrap([notice_lines(year)[0], standard.HEADER_LICENSE, standard.FOOTER_CONTACT], standard.footer_syntax(path) or syntax)
        while lines and not lines[-1].strip():
            lines.pop()
        lines += [""] + footer
        changes.append("footer")
    return newline.join(lines) + newline, changes


def header_problems_for(path: str, text: str, allow_placeholder: bool) -> list[str]:
    """Returns the header and footer problems; in template mode the year may be a year placeholder."""
    if not allow_placeholder:
        return standard.header_problems(path, text)
    return standard.header_problems(path, text.replace(YEAR_PLACEHOLDER, "2000"))


def read_raw(root: str, name: str) -> str | None:
    """Reads a file without translating line endings (keeps CRLF); returns None for unreadable, binary or too large files."""
    full = os.path.join(root, name)
    try:
        if os.path.getsize(full) > standard.MAX_TEXT_BYTES:
            return None
        with open(full, encoding="utf-8", newline="") as stream:
            return stream.read()
    except (OSError, UnicodeDecodeError):
        return None


def tracked(root: str) -> list[str]:
    """Returns the files tracked by git."""
    done = subprocess.run(["git", "-C", root, "ls-files", "-z"], capture_output=True, check=True)
    return [item.decode("utf-8", "surrogateescape") for item in done.stdout.split(b"\0") if item]


def main(argv: list[str] | None = None) -> int:
    """The main function is the entry point of the tool."""
    parser = argparse.ArgumentParser(description="Adds the producer headers and footers to the repository files (preview only by default).")
    parser.add_argument("paths", nargs="*", help="files to complete (all tracked files by default)")
    parser.add_argument("--root", default="", help="repository directory (the root of the repository with the script by default)")
    parser.add_argument("--write", action="store_true", help="writes the changes (preview only without this option)")
    parser.add_argument("--year", default=str(time.gmtime().tm_year), help="year in the legal notice of new headers")
    parser.add_argument("--version", default="1.0.0", help="version in the Version field of new headers")
    parser.add_argument("--date", default=time.strftime("%Y-%m-%d", time.gmtime()), help="data w polu Version")
    parser.add_argument("--template", action="store_true", help="template mode: the year may be a year placeholder")
    arguments = parser.parse_args(argv)
    root = os.path.realpath(arguments.root or standard.default_root())
    config = standard.load_config(os.path.join(root, standard.CONFIG_FILE))
    version = f"{arguments.version}, {arguments.date}"
    names = arguments.paths or tracked(root)
    planned = manual = 0
    for name in sorted(names):
        if standard.matches_any(name, config.header_exempt):
            continue
        text = read_raw(root, name)
        if text is None:
            continue
        updated, changes = plan(name, text, arguments.year, version, arguments.template)
        if not changes:
            continue
        if updated is None:
            manual += 1
            print(f"{name}: {', '.join(changes)}")
            continue
        planned += 1
        print(f"{name}: {', '.join(changes)}")
        if arguments.write:
            with open(os.path.join(root, name), "w", encoding="utf-8", newline="") as stream:
                stream.write(updated)
    verb = "completed" if arguments.write else "to complete"
    print(f"headers: {verb} {planned}, for manual correction {manual}", file=sys.stderr)
    complete = manual == 0 and (planned == 0 or arguments.write)
    return 0 if complete else 1


if __name__ == "__main__":
    sys.exit(main())

# Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
# Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
# Support: support@danaco-group.pl
