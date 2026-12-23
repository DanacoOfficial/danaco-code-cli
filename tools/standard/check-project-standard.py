#!/usr/bin/env python3
# Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
# Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
# https://github.com/DanacoOfficial | support@danaco-group.pl
#
# Module:           tools/standard/check-project-standard.py
# Responsibility:   Layer 1 of the project standard checks: layout, names, phase documents, one-off scripts, untracked files, host paths.
# Dependencies:     git, python3 (standard library only)
# Author:           Danaco Official
# Version:          1.1.2, 2026-12-14
# License:          see the LICENSE file or https://www.danaco-group.pl
"""Check of the repository against the Danaco project standard (layer 1).

The check reads only the git file list and the working tree, uses no network and contains no server paths. The configuration is in
`.github/project-standard.json`, the exceptions with a justification in `.github/standard-exceptions.tsv`. Exit codes: 0 no violations or
`report` mode, 1 violations in `block` mode, 2 invocation or configuration error.
"""
from __future__ import annotations

import argparse
import fnmatch
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass, field
from typing import Callable, Iterable

STANDARD_VERSION = "1.3.0"
CONFIG_FILE = ".github/project-standard.json"
EXCEPTIONS_FILE = ".github/standard-exceptions.tsv"
MEMBERS_FILE = os.path.join(os.path.dirname(os.path.realpath(__file__)), "polish-members.txt")
MODES = ("report", "block")
MAX_TEXT_BYTES = 1_000_000
MAX_LISTED_UNTRACKED = 50

#: Comment syntax by extension (start, end); files without comments (for example JSON) are not subject to the header rule.
HASH_EXTENSIONS = {".py", ".sh", ".bash", ".toml", ".yaml", ".yml", ".ini", ".cfg", ".conf", ".ps1", ".rb", ".tf"}
MARKUP_EXTENSIONS = {".md", ".html", ".htm", ".xml", ".svg"}
SLASH_EXTENSIONS = {".js", ".mjs", ".cjs", ".ts", ".mts", ".cts", ".jsx", ".tsx", ".scss", ".go", ".rs", ".c", ".h", ".cpp", ".java", ".kt", ".swift", ".php"}
DASH_EXTENSIONS = {".sql", ".lua"}
HASH_FILE_NAMES = {".gitignore", ".gitattributes", ".editorconfig", "CODEOWNERS"}
#: Directories whose files without an extension are shell scripts with `#` comments (git hooks).
HASH_DIRECTORIES = (".githooks/",)
#: MDX documents: JSX expression comments, the header after the front matter.
JSX_EXTENSIONS = {".mdx"}
#: Astro components: the header as `//` comments in the component script (front matter), the footer as a JSX expression comment in the template.
ASTRO_EXTENSION = ".astro"
JSX_COMMENT = ("{/* ", " */}")
HEADER_COPYRIGHT = re.compile(r"^Copyright \(c\) \d{4} Danaco Official \| Danaco Holding Group Sp\. z o\.o\. All rights reserved\.$")
HEADER_LICENSE = "Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl"
HEADER_CONTACT = "https://github.com/DanacoOfficial | support@danaco-group.pl"
FOOTER_CONTACT = "Support: support@danaco-group.pl"
#: Database migration patterns (Drizzle, Alembic, Flyway, Prisma, Rails, custom migrations directories): an applied migration has a checksum, so no header is added to it and its content is not changed.
MIGRATION_PATTERNS = ("migrations/**", "**/migrations/**", "drizzle/**", "**/drizzle/**", "alembic/**", "**/alembic/**", "flyway/**", "**/flyway/**", "db/migrate/**", "**/db/migrate/**")
#: Patterns excluded from the header rule by default: migrations, fixtures, test data and data files; the `header_exempt` entries of the configuration are added to this list.
DEFAULT_HEADER_EXEMPT = MIGRATION_PATTERNS + ("fixtures/**", "**/fixtures/**", "testdata/**", "**/testdata/**", "test-data/**", "**/test-data/**", "seed/**", "**/seed/**", "seeds/**", "**/seeds/**",
                                              "__snapshots__/**", "**/__snapshots__/**", "*.csv", "**/*.csv", "*.tsv", "**/*.tsv", "*.ndjson", "**/*.ndjson", "*.jsonl", "**/*.jsonl")
HEADER_FIELDS = ("Module", "Responsibility", "Dependencies", "Author", "Version", "License")
GENERATED_MARKER = re.compile(r"@generated\b|Code generated .* DO NOT EDIT|Generated automatically|Do not edit by hand", re.IGNORECASE)
GENERATED_SCAN_LINES = 12
MINIFIED_LINE_LENGTH = 3000
CODING_LINE = re.compile(r"^[ \t\f]*#.*?coding[:=][ \t]*[-\w.]+")

#: Directories required by the profile (project standard, section 2.3); an alternative in a tuple means "one of". The profile values are names set by Danaco Official as data (the `profil` property of the repository), so the nazwy-ok marker does not mark a name to change.
ARCHIVE_PROFILE = "archiwum"  # nazwy-ok
PROFILES: dict[str, tuple] = {
    "aplikacja": ("apps", "deploy", "docs", "tests"),
    "usluga": ("services", "deploy", "docs", "tests"),
    "wieloskladnikowy": ("apps", "services", "packages", "contracts", "deploy", "docs", "tests"),
    "biblioteka": (("packages", "crates"), "docs", "tests"),
    "konfiguracja": ("docs", "tests"),
    ARCHIVE_PROFILE: (),
}
REQUIRED_FILES = ("README.md", "CONTRIBUTING.md", "SECURITY.md", "CHANGELOG.md", "LICENSE", ".gitignore", ".github/CODEOWNERS")
ROOT_DIRECTORIES = {"apps", "services", "packages", "crates", "contracts", "databases", "tests", "docs", "design", "deploy", "tools",
                    ".github", ".githooks"}
ROOT_FILES = {"README.md", "CONTRIBUTING.md", "SECURITY.md", "CHANGELOG.md", "LICENSE", "NOTICE", "CODE_OF_CONDUCT.md", "SUPPORT.md",
              ".gitignore", ".gitattributes", ".editorconfig", ".env.example"}
ROOT_TOOLCHAIN = re.compile(
    r"^(?:package\.json|package-lock\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|yarn\.lock|bun\.lockb?|tsconfig[\w.-]*\.json|"
    r"Cargo\.(?:toml|lock)|rust-toolchain(?:\.toml)?|rustfmt\.toml|go\.(?:mod|sum|work|work\.sum)|pyproject\.toml|uv\.lock|"
    r"requirements[\w.-]*\.txt|Makefile|justfile|Dockerfile|compose\.ya?ml|\.dockerignore|\.cargo|"
    r"\.(?:gitleaks\.toml|gitleaksignore|shellcheckrc|nvmrc|node-version|tool-versions|npmrc|prettierrc[\w.]*|prettierignore|"
    r"eslintrc[\w.]*|eslintignore)|"
    r"(?:eslint|prettier|vite|vitest|next|tailwind|postcss|playwright|jest)\.config\.(?:js|mjs|cjs|ts))$")
WELL_KNOWN_NAMES = re.compile(
    r"^(?:README|LICENSE|LICENCE|NOTICE|CHANGELOG|CONTRIBUTING|SECURITY|SUPPORT|CODE_OF_CONDUCT|CODEOWNERS|COPYING|AUTHORS|"
    r"Makefile|Dockerfile|Jenkinsfile|Cargo|ISSUE_TEMPLATE|PULL_REQUEST_TEMPLATE|DISCUSSION_TEMPLATE)(?:[.\w-]*)$")
SCRIPT_EXTENSIONS = {"sh", "bash", "zsh", "ps1", "bat", "cmd"}
SHEBANG_EXTENSIONS = {"py", "js", "mjs", "cjs", "rb", "pl", ""}
SCRIPT_LOCATIONS = re.compile(r"^(?:tools/|\.githooks/|deploy/steps/|(?:.*/)?scripts/|(?:.*/)?tests?/|(?:.*/)?test-suite/)")
DOCUMENT_EXTENSIONS = {".md", ".txt", ".rst"}
TRANSIENT_EXTENSIONS = {".bak", ".old", ".orig", ".tmp", ".log", ".out", ".swp", ".rej"}
TRANSIENT_TOKENS = {"tmp", "temp", "scratch", "draft", "drafts", "notes", "copy", "kopia"}
TRANSIENT_ALLOWED = {"release-notes"}
#: A host path is a segment of an absolute path: the slash is at the start of the line or after whitespace, a quote, `=`, `:`, a bracket or a comma, but not after a name character
#: (part of a URL or a domain name) nor after another slash (`//domain`).
PATH_START = r"(?:^|(?<=[\s\"'`=:(\[,{<]))"
#: Generic patterns of account and service paths, common to every host.
GENERIC_HOST_PATTERNS = (re.compile(PATH_START + r"/srv/"), re.compile(PATH_START + r"/home/[a-z][\w.-]*/[\w.~-]"), re.compile(PATH_START + r"/root/"))
GENERIC_HOST_GREP = (r"/srv/", r"/home/[a-z]", r"/root/")
#: Environment variable with comma-separated host names: an entry starting with a slash is a path, the others are server names.
#: The names of a specific server are not stored in the repository; on a Danaco server the danaco-git-test verification sets them.
HOST_NAMES_VARIABLE = "DANACO_PROJECT_STANDARD_HOST_NAMES"
IGNORE_MARKER = "standard-ok"

PHASE_NAME_PATTERNS = (
    ("report, status, plan, protocol or review at the start of the name (Polish names)", re.compile(r"^(?:raport|stan|plan|protokol|kontrola)(?:[-_.]|$)")),
    ("brief or assignment at the start of the name (Polish names)", re.compile(r"^(?:brief|zlecenie)")),
    ("stage member in the name (Polish names)", re.compile(r"(?:^|[-_.])etap(?![a-z])")),
    ("date in the name", re.compile(r"(?<!\d)20\d{2}[-_.]?(?:0[1-9]|1[0-2])[-_.]?(?:0[1-9]|[12]\d|3[01])(?!\d)(?![-_]\d+(?:[-_.]|$))")),
)
PHASE_LOG_LINE = re.compile(
    r"^\s*(?:[-*+>|]\s*)*\[?(?:\d{4}-\d{2}-\d{2}[ T])?(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?\]?(?=[\s|\]-]|$)")
PHASE_WORDS = re.compile(r"\bw toku\b", re.IGNORECASE)
PHASE_MIN_LINES = 3
#: Folding of Polish letters to ASCII before the lookup in the list of Polish members (the letters are given as escape sequences).
ASCII_FOLD = str.maketrans("\u0105\u0107\u0119\u0142\u0144\u00f3\u015b\u017a\u017c", "acelnoszz")
#: Extensions in which the language ties the file name to the class name (uppercase letters are a language requirement, not a naming choice).
CASE_LANGUAGE_EXTENSIONS = {".kt", ".kts", ".java", ".swift", ".cs", ".m", ".mm"}
#: Names imposed by tools and frameworks are exempt from the letter case rule.
CASE_FRAMEWORK_NAMES = {"androidTest", "AndroidManifest.xml", "CMakeLists.txt", "Package.swift", "Podfile", "Gemfile", "Rakefile", "Pipfile",
                        "Procfile", "Vagrantfile", "WORKSPACE", "BUILD", "OWNERS"}
CASE_ROUTE_SEGMENT = re.compile(r"^[\[(@].*[\])]$")
HISTORY_STEMS = {"changelog", "history", "release-notes", "releases"}
NAME_FORM = re.compile(r"^[._]{0,2}[a-z0-9][a-z0-9._-]*$")


@dataclass(frozen=True)
class Violation:
    """Single rule violation: rule identifier, path, line, message and suggested fix."""

    rule: str
    path: str
    line: int
    message: str
    fix: str


@dataclass(frozen=True)
class Entry:
    """Tracked repository entry: path and git file mode."""

    path: str
    mode: str


@dataclass
class Config:
    """Settings read from .github/project-standard.json."""

    profile: str
    mode: str = "block"
    host_independent: bool = False
    root_allow: list[str] = field(default_factory=list)
    case_exempt: list[str] = field(default_factory=list)
    header_exempt: list[str] = field(default_factory=list)


@dataclass
class Context:
    """State shared by the rules: repository root, settings, tracked entries, checked entries, polish members and the staged flag."""

    root: str
    config: Config
    all_entries: list[Entry]
    entries: list[Entry]
    members: set[str]
    staged: bool

    def run_git(self, *arguments: str) -> bytes:
        """Runs git in the repository and returns its standard output; raises ConfigError when git ends with a code other than 0 or 1."""
        done = subprocess.run(["git", *arguments], cwd=self.root, capture_output=True, check=False,
                              env=git_environment(self.root))
        if done.returncode not in (0, 1):
            raise ConfigError(f"git {arguments[0]}: {done.stderr.decode('utf-8', 'replace').strip()}")
        return done.stdout


class ConfigError(Exception):
    """Configuration or invocation error; ends the check with code 2."""


def git_environment(root: str) -> dict[str, str]:
    """Git environment without index locks and with a trusted repository directory (the check may run from an account other than the owner of the repository directory)."""
    return {**environment_without_git_location(), "GIT_OPTIONAL_LOCKS": "0", "GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "safe.directory", "GIT_CONFIG_VALUE_0": root}


def fold(text: str) -> str:
    return text.lower().translate(ASCII_FOLD)


def tokens(name: str) -> list[str]:
    return [item for item in re.split(r"[^a-z0-9]+", fold(name)) if item]


def load_members(path: str = MEMBERS_FILE) -> set[str]:
    """Returns the set of polish name members from the members file, without comments and empty lines."""
    with open(path, encoding="utf-8") as stream:
        return {line.strip() for line in stream if line.strip() and not line.startswith("#")}


def load_config(path: str) -> Config:
    """Reads and validates the settings file; raises ConfigError for a missing file, invalid JSON or invalid values."""
    try:
        with open(path, encoding="utf-8") as stream:
            data = json.load(stream)
    except (OSError, json.JSONDecodeError) as error:
        raise ConfigError(f"configuration {path}: {error}") from error
    if data.get("profile") not in PROFILES:
        raise ConfigError(f"configuration {path}: the profile must be one of {', '.join(PROFILES)}")
    if data.get("mode", "block") not in MODES:
        raise ConfigError(f"configuration {path}: the mode must be one of {', '.join(MODES)}")
    return Config(profile=data["profile"], mode=data.get("mode", "block"), host_independent=bool(data.get("host_independent", False)),
                  root_allow=list(data.get("root_allow", [])), case_exempt=list(data.get("case_exempt", [])),
                  header_exempt=list(DEFAULT_HEADER_EXEMPT) + list(data.get("header_exempt", [])))


def load_exceptions(path: str) -> list[tuple[str, str]]:
    """Reads the exceptions: rule, path pattern, justification; a line without a justification is a configuration error."""
    result: list[tuple[str, str]] = []
    if not os.path.isfile(path):
        return result
    with open(path, encoding="utf-8") as stream:
        for number, raw in enumerate(stream, start=1):
            line = raw.rstrip("\n")
            if not line.strip() or line.startswith("#"):
                continue
            columns = line.split("\t")
            if len(columns) != 3 or not all(column.strip() for column in columns):
                raise ConfigError(f"{path}, line {number}: three columns required: rule, path pattern, justification")
            result.append((columns[0].strip(), columns[1].strip()))
    return result


def excepted(exceptions: list[tuple[str, str]], violation: Violation) -> bool:
    """Returns True when an exception row matches the rule and the path of the violation."""
    for rule, pattern in exceptions:
        if rule not in (violation.rule, violation.rule.split(".")[0] + ".*", "*"):
            continue
        if fnmatch.fnmatch(violation.path, pattern):
            return True
        if pattern.endswith("/**") and violation.path.startswith(pattern[:-2]):
            return True
    return False


def matches_any(path: str, patterns: Iterable[str]) -> bool:
    return any(fnmatch.fnmatch(path, pattern) or (pattern.endswith("/**") and path.startswith(pattern[:-2])) for pattern in patterns)


def read_entries(root: str) -> list[Entry]:
    """Returns the tracked entries of the repository without symbolic links and submodules; raises ConfigError when git ls-files fails."""
    done = subprocess.run(["git", "ls-files", "-s", "-z"], cwd=root, capture_output=True, check=False,
                          env=git_environment(root))
    if done.returncode != 0:
        raise ConfigError("git ls-files: " + done.stderr.decode("utf-8", "replace").strip())
    entries: list[Entry] = []
    for record in done.stdout.split(b"\0"):
        if not record:
            continue
        meta, _, path = record.partition(b"\t")
        mode = meta.split(b" ")[0].decode("ascii")
        if mode != "120000" and mode != "160000":
            entries.append(Entry(path.decode("utf-8", "surrogateescape"), mode))
    return entries


def staged_paths(root: str) -> set[str]:
    """Returns the paths added, copied, modified or renamed in the index."""
    done = subprocess.run(["git", "diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"], cwd=root, capture_output=True,
                          check=False, env=git_environment(root))
    return {item.decode("utf-8", "surrogateescape") for item in done.stdout.split(b"\0") if item}


def rule_required(ctx: Context) -> list[Violation]:
    """The layout.required rule checks the directories and files required by the profile."""
    paths = {entry.path for entry in ctx.all_entries}
    directories = {path.split("/")[0] for path in paths if "/" in path}
    found: list[Violation] = []
    for requirement in PROFILES[ctx.config.profile]:
        alternatives = requirement if isinstance(requirement, tuple) else (requirement,)
        if not any(item in directories for item in alternatives):
            found.append(Violation("layout.required", "/".join(alternatives), 0,
                                   f"missing directory required by the profile {ctx.config.profile}: {' or '.join(alternatives)}",
                                   "Add the directory with a README.md file that describes its role."))
    files = REQUIRED_FILES if ctx.config.profile != ARCHIVE_PROFILE else ("README.md",)
    found.extend(Violation("layout.required", name, 0, f"missing file required by the project standard: {name}",
                           "Add the file according to the Danaco repository template.") for name in files if name not in paths)
    return found


def rule_root_entries(ctx: Context) -> list[Violation]:
    """The layout.root-entries rule allows in the root only the entries of the profile pattern, the tools and the root_allow list."""
    seen: dict[str, bool] = {}
    for entry in ctx.all_entries:
        first, separator, _ = entry.path.partition("/")
        seen[first] = seen.get(first, False) or bool(separator)
    found: list[Violation] = []
    for name, is_directory in sorted(seen.items()):
        allowed = (name in ROOT_DIRECTORIES) if is_directory else (name in ROOT_FILES)
        if allowed or ROOT_TOOLCHAIN.match(name) or matches_any(name, ctx.config.root_allow):
            continue
        kind = "directory" if is_directory else "file"
        found.append(Violation("layout.root-entries", name, 0, f"{kind} {name} in the repository root is not part of the profile pattern",
                               "Move the content to a directory of the pattern (docs, tools, deploy, apps, services, packages) or remove it; "
                               "add an exception to root_allow with a justification in standard-exceptions.tsv."))
    return found


NESTING = (
    (re.compile(r"^docs/(?:.*/)?docs/"), "nested docs directory inside docs"),
    (re.compile(r"^deploy/(?:.*/)?deploy/"), "nested deploy directory inside deploy"),
    (re.compile(r"^deploy/systemd/"), "deploy/systemd directory (systemd units belong to the server configuration repository)"),
)


def rule_nesting(ctx: Context) -> list[Violation]:
    """The layout.nesting rule forbids the nestings docs/**/docs, deploy/**/deploy and deploy/systemd."""
    found: list[Violation] = []
    reported: set[str] = set()
    for entry in ctx.entries:
        for pattern, description in NESTING:
            match = pattern.match(entry.path)
            if match and match.group(0) not in reported:
                reported.add(match.group(0))
                found.append(Violation("layout.nesting", match.group(0).rstrip("/"), 0, f"{description}: {entry.path}",
                                       "Flatten the layout: documents in docs/<topic>/, the release recipe in deploy/."))
    return found


def rule_language(ctx: Context) -> list[Violation]:
    """The naming.language rule requires English members in file and directory names (embedded list of Polish members)."""
    found: list[Violation] = []
    reported: set[str] = set()
    for entry in ctx.entries:
        parts = entry.path.split("/")
        for index, part in enumerate(parts):
            prefix = "/".join(parts[: index + 1])
            if prefix in reported:
                continue
            stem = part if index < len(parts) - 1 else os.path.splitext(part)[0]
            polish = [item for item in tokens(stem) if item in ctx.members]
            if polish:
                reported.add(prefix)
                found.append(Violation("naming.language", prefix, 0, f"the name {prefix} contains a Polish member: {', '.join(polish)}",
                                       "Give an English name by the function of the element (file and directory names are English)."))
    return found


def rule_case(ctx: Context) -> list[Violation]:
    """The naming.case rule allows lowercase letters, digits, hyphens and periods in names, without spaces and non-ASCII characters."""
    found: list[Violation] = []
    reported: set[str] = set()
    for entry in ctx.entries:
        parts = entry.path.split("/")
        for index, part in enumerate(parts):
            prefix = "/".join(parts[: index + 1])
            if (prefix in reported or NAME_FORM.match(part) or WELL_KNOWN_NAMES.match(part) or part in CASE_FRAMEWORK_NAMES
                    or CASE_ROUTE_SEGMENT.match(part) or matches_any(prefix, ctx.config.case_exempt)
                    or (index == len(parts) - 1 and os.path.splitext(part)[1].lower() in CASE_LANGUAGE_EXTENSIONS)):
                continue
            reported.add(prefix)
            found.append(Violation("naming.case", prefix, 0, f"the name {part} is not made of lowercase letters, digits, hyphens and periods",
                                   "Write the name in lowercase ASCII letters with words separated by hyphens."))
    return found


def rule_transient_extension(ctx: Context) -> list[Violation]:
    """The transient.extension rule reports *.bak, *.old, *.orig, *.tmp, *.log and *.out files, which do not belong in the repository."""
    return [Violation("transient.extension", entry.path, 0, f"the file {entry.path} has the extension of a temporary file or a copy",
                      "Remove the file; the git history replaces copies, and program output lives outside the repository.")
            for entry in ctx.entries if os.path.splitext(entry.path)[1].lower() in TRANSIENT_EXTENSIONS or entry.path.endswith("~")]


def rule_transient_name(ctx: Context) -> list[Violation]:
    """The transient.name rule reports working names: tmp, scratch, draft, notes, test1, copy and kopia."""
    found: list[Violation] = []
    reported: set[str] = set()
    for entry in ctx.entries:
        parts = entry.path.split("/")
        for index, part in enumerate(parts):
            prefix = "/".join(parts[: index + 1])
            stem = part if index < len(parts) - 1 else os.path.splitext(part)[0]
            if prefix in reported or fold(stem) in TRANSIENT_ALLOWED:
                continue
            words = tokens(stem)
            working = [item for item in words if item in TRANSIENT_TOKENS or re.fullmatch(r"test\d+", item)]
            if working or re.search(r"\(\d+\)", part):
                reported.add(prefix)
                found.append(Violation("transient.name", prefix, 0, f"the name {prefix} is a working name ({', '.join(working) or '(1)'})",
                                       "Give a name by the function of the file or remove the file."))
    return found


def read_text(root: str, path: str) -> str | None:
    """Returns the text of a file, or None for a file that is missing, binary or larger than the text limit."""
    full = os.path.join(root, path)
    try:
        if os.path.getsize(full) > MAX_TEXT_BYTES:
            return None
        with open(full, encoding="utf-8", errors="replace") as stream:
            return stream.read()
    except OSError:
        return None


def prose_lines(text: str) -> list[tuple[int, str]]:
    """Returns the prose lines without code blocks and without the lines marked standard-ok."""
    result: list[tuple[int, str]] = []
    fence = ""
    for number, line in enumerate(text.splitlines(), start=1):
        opening = re.match(r"^\s*(`{3,}|~{3,})", line)
        if fence:
            if line.strip().startswith(fence):
                fence = ""
            continue
        if opening:
            fence = opening.group(1)
            continue
        if IGNORE_MARKER not in line:
            result.append((number, line))
    return result


def rule_phase_document(ctx: Context) -> list[Violation]:
    """The docs.phase-document rule reports phase documents: reports, status, plans, briefs, assignments, protocols, names with a date and logs with times."""
    found: list[Violation] = []
    for entry in ctx.entries:
        extension = os.path.splitext(entry.path)[1].lower()
        if extension not in DOCUMENT_EXTENSIONS:
            continue
        stem = fold(os.path.splitext(os.path.basename(entry.path))[0])
        reasons = [description for description, pattern in PHASE_NAME_PATTERNS if pattern.search(stem)]
        line_number = 1
        text = read_text(ctx.root, entry.path)
        if text is not None:
            if any(IGNORE_MARKER in line for line in text.splitlines()[:5]):
                reasons = []
            prose = [] if stem in HISTORY_STEMS else prose_lines(text)
            hours = [number for number, line in prose if PHASE_LOG_LINE.match(line)]
            phases = [number for number, line in prose if PHASE_WORDS.search(line)]
            if len(hours) >= PHASE_MIN_LINES:
                reasons.append(f"log with times ({len(hours)} lines starting with a time)")
                line_number = hours[0]
            if len(phases) >= PHASE_MIN_LINES:
                reasons.append(f"description of work progress ({len(phases)} lines with the Polish phrase for in progress)")
        if reasons:
            found.append(Violation("docs.phase-document", entry.path, line_number, f"the file {entry.path} has the features of a phase document: " + "; ".join(reasons),
                                   "Phase documents are created outside the repository; a permanent document describes the current state."))
    return found


def is_script(ctx: Context, entry: Entry) -> bool:
    """Recognizes a script by its extension, executable mode or interpreter line."""
    extension = os.path.splitext(entry.path)[1].lower().lstrip(".")
    if extension in SCRIPT_EXTENSIONS or entry.mode == "100755":
        return True
    if extension in SHEBANG_EXTENSIONS:
        try:
            with open(os.path.join(ctx.root, entry.path), "rb") as stream:
                return stream.read(2) == b"#!"
        except OSError:
            return False
    return False


def rule_unreferenced_script(ctx: Context) -> list[Violation]:
    """The scripts.unreferenced rule reports a script outside tools/, scripts/, deploy/steps/, .githooks/ and tests/ that nothing refers to."""
    candidates = [entry for entry in ctx.entries if not SCRIPT_LOCATIONS.match(entry.path) and is_script(ctx, entry)]
    if not candidates:
        return []
    names = sorted({entry.path for entry in candidates} | {os.path.basename(entry.path) for entry in candidates})
    referenced: set[str] = set()
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".txt") as patterns:
        patterns.write("\n".join(names) + "\n")
        patterns.flush()
        output = ctx.run_git("grep", "-I", "-o", "-F", "-f", patterns.name, "--", ".")
    for record in output.decode("utf-8", "surrogateescape").splitlines():
        source, _, hit = record.partition(":")
        for entry in candidates:
            if source != entry.path and hit in (entry.path, os.path.basename(entry.path)):
                referenced.add(entry.path)
    return [Violation("scripts.unreferenced", entry.path, 0, f"the script {entry.path} is outside tools/, scripts/, deploy/steps/ and .githooks/, and nothing refers to it",
                      "Remove the one-off script or move it to tools/ and reference it in a README, a workflow or the release recipe.")
            for entry in candidates if entry.path not in referenced]


def rule_untracked(ctx: Context) -> list[Violation]:
    """The worktree.untracked rule reports untracked and unignored files in the working tree."""
    output = ctx.run_git("status", "--porcelain=v1", "--untracked-files=all", "-z")
    paths = [record[3:].decode("utf-8", "surrogateescape") for record in output.split(b"\0") if record.startswith(b"?? ")]
    found = [Violation("worktree.untracked", path, 0, f"the file {path} is untracked and not ignored",
                       "Add the file to the repository, list it in .gitignore or remove it.") for path in paths[:MAX_LISTED_UNTRACKED]]
    if len(paths) > MAX_LISTED_UNTRACKED:
        found.append(Violation("worktree.untracked", ".", 0, f"{len(paths)} untracked files in total ({MAX_LISTED_UNTRACKED} listed)",
                               "Remove the working files from the working tree."))
    return found


def host_names(value: str | None = None) -> list[str]:
    """Returns the host names from the DANACO_PROJECT_STANDARD_HOST_NAMES variable (or from the given value) without empty entries."""
    raw = os.environ.get(HOST_NAMES_VARIABLE, "") if value is None else value
    return [item.strip() for item in raw.split(",") if item.strip()]


def host_patterns(names: list[str]) -> tuple[list[re.Pattern[str]], str]:
    """Builds the patterns of the host.paths rule and the grep expression from the generic patterns and the host names."""
    patterns = list(GENERIC_HOST_PATTERNS)
    grep = list(GENERIC_HOST_GREP)
    for name in names:
        escaped = re.escape(name)
        patterns.append(re.compile(PATH_START + escaped + r"(?![\w-])" if name.startswith("/") else r"(?<![\w/.-])" + escaped + r"(?![\w.-])"))
        grep.append(re.sub(r"([.^$*+?()\[\]{}|\\])", r"\\\1", name))
    return patterns, "|".join(grep)


def rule_host_paths(ctx: Context) -> list[Violation]:
    """The host.paths rule forbids host paths, server names and account directories in global repositories."""
    if not ctx.config.host_independent:
        return []
    patterns, expression = host_patterns(host_names())
    arguments = ["grep", "-I", "-n", "-E", expression, "--"]
    scope = [entry.path for entry in ctx.entries] if ctx.staged else ["."]
    output = ctx.run_git(*arguments, *scope) if scope else b""
    found: list[Violation] = []
    for record in output.decode("utf-8", "surrogateescape").splitlines():
        path, _, rest = record.partition(":")
        number, _, text = rest.partition(":")
        if IGNORE_MARKER in text or path.startswith("tools/standard/"):
            continue
        for pattern in patterns:
            if pattern.search(text):
                found.append(Violation("host.paths", path, int(number) if number.isdigit() else 0,
                                       f"the file {path} contains a server host path or name: {pattern.search(text).group(0)}",
                                       "A global repository contains no server paths; move the value to the environment configuration."))
                break
    return found


def comment_syntax(path: str) -> tuple[str, str] | None:
    """Returns the single-line comment syntax (start, end) by file type, or None for a format without comments."""
    name = os.path.basename(path)
    extension = os.path.splitext(name)[1].lower()
    if extension in HASH_EXTENSIONS or name in HASH_FILE_NAMES:
        return "# ", ""
    if extension in MARKUP_EXTENSIONS:
        return "<!-- ", " -->"
    if extension in SLASH_EXTENSIONS:
        return "// ", ""
    if extension == ".css":
        return "/* ", " */"
    if extension in DASH_EXTENSIONS:
        return "-- ", ""
    if extension in JSX_EXTENSIONS:
        return JSX_COMMENT
    if extension == ASTRO_EXTENSION:
        return "// ", ""
    if not extension and path.startswith(HASH_DIRECTORIES):
        return "# ", ""
    return None


def footer_syntax(path: str) -> tuple[str, str] | None:
    """Returns the comment syntax of the footer: the template comment for an Astro component, otherwise the syntax of the header."""
    if os.path.splitext(path)[1].lower() == ASTRO_EXTENSION:
        return JSX_COMMENT
    return comment_syntax(path)


def comment_body(line: str, syntax: tuple[str, str]) -> str | None:
    """Returns the content of a line that is a comment in the given syntax (without the markers), or None for another line."""
    opening, closing = syntax[0].strip(), syntax[1].strip()
    text = line.strip()
    if not text.startswith(opening) or (closing and not text.endswith(closing)):
        return None
    return text[len(opening):len(text) - len(closing)].strip()


def header_start(path: str, lines: list[str]) -> int:
    """Returns the index of the line where the header starts: after the shebang, the encoding line, the front matter block, DOCTYPE and the XML declaration."""
    extension = os.path.splitext(path)[1].lower()
    first = lines[0] if lines else ""
    index = 1 if first.startswith("#!") and extension not in MARKUP_EXTENSIONS and extension != ".css" else 0
    line = lines[index] if index < len(lines) else ""
    if extension == ".py" and CODING_LINE.match(line):
        return index + 1
    if extension == ".php" and line.lstrip().startswith("<?php"):
        return index + 1
    if extension == ASTRO_EXTENSION and first.strip() == "---":
        return 1
    if extension in (".md", ".mdx") and first.strip() == "---":
        for position in range(1, len(lines)):
            if lines[position].strip() in ("---", "..."):
                return position + 1
        return 0
    if extension in (".html", ".htm") and first.lstrip().lower().startswith("<!doctype"):
        return 1
    if extension in (".xml", ".svg") and first.lstrip().startswith("<?xml"):
        return 1
    return index


def is_generated_text(lines: list[str]) -> bool:
    """Recognizes a generated file (a marker in the first lines) or a minified file (a line longer than the limit)."""
    if any(GENERATED_MARKER.search(line) for line in lines[:GENERATED_SCAN_LINES]):
        return True
    return any(len(line) > MINIFIED_LINE_LENGTH for line in lines)


def header_problems(path: str, text: str) -> list[str]:
    """Returns the header and footer problems of a file: an empty list means compliance, and an empty, generated or comment-less file is skipped."""
    syntax = comment_syntax(path)
    lines = text.splitlines()
    if syntax is None or not text.strip() or is_generated_text(lines):
        return []
    start = header_start(path, lines)
    block: list[str] = []
    for line in lines[start:]:
        body = comment_body(line, syntax)
        if body is None:
            break
        block.append(body)
    problems: list[str] = []
    notice = (block + ["", "", ""])[:3]
    if not HEADER_COPYRIGHT.match(notice[0]) or notice[1] != HEADER_LICENSE or notice[2] != HEADER_CONTACT:
        problems.append("missing producer header (three lines of the legal notice at the start of the file)")
    else:
        names = {item.split(":", 1)[0].strip() for item in block[3:] if ":" in item}
        missing = [name for name in HEADER_FIELDS if name not in names]
        if missing:
            problems.append("header fields missing: " + ", ".join(missing))
    closing = footer_syntax(path) or syntax
    last = [comment_body(line, closing) or "" for line in [item for item in lines if item.strip()][-3:]]
    if len(last) < 3 or not HEADER_COPYRIGHT.match(last[0]) or last[1] != HEADER_LICENSE or last[2] != FOOTER_CONTACT:
        problems.append("missing producer footer (three comment lines at the end of the file)")
    return problems


def rule_headers(ctx: Context) -> list[Violation]:
    """The headers.required rule requires the producer header and footer in source files, scripts, configuration files with comments and documents."""
    found: list[Violation] = []
    for entry in ctx.entries:
        if comment_syntax(entry.path) is None or matches_any(entry.path, ctx.config.header_exempt):
            continue
        text = read_text(ctx.root, entry.path)
        if text is None:
            continue
        found.extend(Violation("headers.required", entry.path, 1, f"file {entry.path}: {problem}",
                               "Add the header and footer with tools/standard/add-headers.py --write or list the file in header_exempt of the configuration.")
                     for problem in header_problems(entry.path, text))
    return found


def is_migration(path: str) -> bool:
    """Recognizes a database migration file by its directory (migrations, drizzle, alembic, flyway, db/migrate); Markdown documents are not migrations."""
    return not path.endswith(".md") and matches_any(path, MIGRATION_PATTERNS)


def migration_references(ctx: Context) -> list[str]:
    """Returns the reference points of applied migrations: origin/main and the latest release tag merged into HEAD (no commits or tags give an empty list)."""
    if not ctx.run_git("rev-parse", "--verify", "--quiet", "HEAD").strip():
        return []
    references = []
    if ctx.run_git("rev-parse", "--verify", "--quiet", "origin/main^{commit}").strip():
        references.append("origin/main")
    tags = ctx.run_git("tag", "--merged", "HEAD", "--sort=-creatordate").decode("utf-8", "replace").split()
    if tags:
        references.append(tags[0])
    return references


def moved_paths(ctx: Context, reference: str) -> set[str]:
    """Returns the former paths of files moved relative to the reference point (git rename detection by content similarity); a moved migration does not disappear."""
    listing = ctx.run_git("diff", "--name-status", "-M", "--diff-filter=R", reference).decode("utf-8", "replace")
    return {row.split("\t")[1] for row in listing.splitlines() if row.startswith("R") and row.count("\t") >= 2}


def first_changed_line(diff: str) -> int:
    """Returns the number of the first changed line of the new file version from a unified diff (1 when the change only removes lines)."""
    match = re.search(r"^@{2} -\S+ \+(\d+)", diff, re.MULTILINE)
    return max(1, int(match.group(1))) if match else 1


def rule_applied_migrations(ctx: Context) -> list[Violation]:
    """The migrations.applied-changed rule: the content of a migration that exists in the previous release tag or in origin/main must not change (an applied migration has a checksum), and the file must not disappear."""
    candidates = [entry.path for entry in ctx.entries if is_migration(entry.path)]
    references = migration_references(ctx) if candidates or not ctx.staged else []
    found: list[Violation] = []
    for reference in references:
        for path in candidates:
            if not ctx.run_git("ls-tree", "--name-only", reference, "--", path).strip():
                continue
            diff = ctx.run_git("diff", "--unified=0", "--no-color", reference, "--", path).decode("utf-8", "replace")
            if diff.strip():
                found.append(Violation("migrations.applied-changed", path, first_changed_line(diff), f"the migration {path} exists in {reference} and was changed; an applied migration has a checksum, so a change of its content blocks the deployment",
                                       f"Restore the content with git checkout {reference} -- {path} and add a new migration with the needed change; a migration is not changed after it is applied."))
        if ctx.staged:
            continue
        listed = ctx.run_git("ls-tree", "-r", "--name-only", reference).decode("utf-8", "replace").splitlines()
        moved = moved_paths(ctx, reference)
        missing = sorted(item for item in listed if is_migration(item) and item not in moved and not os.path.exists(os.path.join(ctx.root, item)))
        found.extend(Violation("migrations.applied-changed", path, 1, f"the migration {path} exists in {reference} but is missing from the working tree",
                               f"Restore the file with git checkout {reference} -- {path}; an applied migration is not removed.") for path in missing)
    return found


#: Rules in the order of execution; "staged" means participation in the check before a commit (the fast subset).
RULES: tuple[tuple[str, bool, Callable[[Context], list[Violation]]], ...] = (
    ("layout.required", False, rule_required),
    ("layout.root-entries", False, rule_root_entries),
    ("layout.nesting", True, rule_nesting),
    ("naming.language", True, rule_language),
    ("naming.case", True, rule_case),
    ("transient.extension", True, rule_transient_extension),
    ("transient.name", True, rule_transient_name),
    ("docs.phase-document", True, rule_phase_document),
    ("scripts.unreferenced", True, rule_unreferenced_script),
    ("worktree.untracked", False, rule_untracked),
    ("host.paths", True, rule_host_paths),
    ("headers.required", True, rule_headers),
    ("migrations.applied-changed", True, rule_applied_migrations),
)


def run(root: str, config: Config, exceptions: list[tuple[str, str]], staged: bool, members: set[str]) -> tuple[list[Violation], dict[str, float]]:
    """Runs the rules on the repository and returns the violations not covered by exceptions together with the time of each rule."""
    all_entries = read_entries(root)
    entries = all_entries
    if staged:
        names = staged_paths(root)
        entries = [entry for entry in all_entries if entry.path in names]
    ctx = Context(root, config, all_entries, entries, members, staged)
    violations: list[Violation] = []
    timing: dict[str, float] = {}
    for rule_id, in_staged, function in RULES:
        if staged and not in_staged:
            continue
        started = time.perf_counter()
        violations.extend(item for item in function(ctx) if not excepted(exceptions, item))
        timing[rule_id] = (time.perf_counter() - started) * 1000
    return violations, timing


GIT_LOCATION_VARIABLES = ("GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_PREFIX", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES")


def environment_without_git_location() -> dict[str, str]:
    """Returns the environment without the variables a git hook uses to point to the repository directory (GIT_DIR and similar), so that the file location determines the root."""
    return {name: value for name, value in os.environ.items() if name not in GIT_LOCATION_VARIABLES}


def default_root() -> str:
    """Determines the repository root: the directory that contains `tools/standard` with the script (with the configuration file), then `git rev-parse` in an environment without GIT_DIR."""
    script_root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.realpath(__file__))))
    if os.path.isfile(os.path.join(script_root, CONFIG_FILE)):
        return script_root
    for directory in (os.path.dirname(os.path.realpath(__file__)), os.getcwd()):
        done = subprocess.run(["git", "-C", directory, "rev-parse", "--show-toplevel"], capture_output=True, text=True, check=False,
                              env=environment_without_git_location())
        if done.returncode == 0 and done.stdout.strip():
            return done.stdout.strip()
    return os.getcwd()


def main(argv: list[str] | None = None) -> int:
    """Entry point of the check: returns 0 without blocking violations, 1 with violations in block mode, 2 for a configuration or invocation error."""
    parser = argparse.ArgumentParser(description="Check of the repository against the Danaco project standard (layer 1).")
    parser.add_argument("--root", default="", help="repository directory (the root of the repository that contains the script by default)")
    parser.add_argument("--staged", action="store_true", help="fast subset of the rules for the staged changes (pre-commit hook)")
    parser.add_argument("--full", action="store_true", help="all rules (pre-push hook, CI, release); the default mode")
    parser.add_argument("--config", default="", help="configuration file (.github/project-standard.json by default)")
    parser.add_argument("--exceptions", default="", help="exceptions file (.github/standard-exceptions.tsv by default)")
    parser.add_argument("--mode", choices=MODES, default="", help="nadpisuje tryb z konfiguracji")
    parser.add_argument("--timing", action="store_true", help="prints the execution time of every rule")
    parser.add_argument("--format", choices=("text", "tsv"), default="text", help="output form")
    parser.add_argument("--version", action="version", version=f"check-project-standard {STANDARD_VERSION}")
    arguments = parser.parse_args(argv)
    root = os.path.realpath(arguments.root or default_root())
    started = time.perf_counter()
    try:
        config = load_config(arguments.config or os.path.join(root, CONFIG_FILE))
        exceptions = load_exceptions(arguments.exceptions or os.path.join(root, EXCEPTIONS_FILE))
        violations, timing = run(root, config, exceptions, arguments.staged and not arguments.full, load_members())
    except ConfigError as error:
        print(f"project standard: error: {error}", file=sys.stderr)
        return 2
    mode = arguments.mode or config.mode
    for item in violations:
        if arguments.format == "tsv":
            print("\t".join((item.rule, item.path, str(item.line), item.message, item.fix)))
        else:
            location = f"{item.path}:{item.line}" if item.line else item.path
            print(f"[{item.rule}] {location}: {item.message} Fix: {item.fix}")
    elapsed = (time.perf_counter() - started) * 1000
    if arguments.timing:
        for rule_id, milliseconds in timing.items():
            print(f"time {rule_id}: {milliseconds:.0f} ms", file=sys.stderr)
    print(f"project standard {STANDARD_VERSION}: {len(violations)} violations, mode {mode}, profile {config.profile}, time {elapsed:.0f} ms",
          file=sys.stderr)
    return 1 if violations and mode == "block" else 0


if __name__ == "__main__":
    sys.exit(main())

# Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
# Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
# Support: support@danaco-group.pl
