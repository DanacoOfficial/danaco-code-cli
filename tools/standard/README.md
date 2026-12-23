<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           tools/standard/README.md -->
<!-- Responsibility:   Describes the layer 1 checks of the project standard. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.0.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Project standard check (layer 1)

This directory holds the reference copy of the check of the repository against the Danaco project standard. The `check-project-standard.py` and
`polish-members.txt` files are identical in every Danaco repository: they are not changed locally. A rule change goes to the reference copy in the `git/`
program of the `danaco-code-mcp` repository (`git/danaco_git/templates/repository-en/tools/standard`), and the server check (layer 2) detects a copy that differs from the reference.

## Invocation

```text
python3 -I tools/standard/check-project-standard.py --full      # all rules (pre-push, CI, release)
python3 -I tools/standard/check-project-standard.py --staged    # fast subset for the staged changes (pre-commit)
python3 -I tools/standard/check-project-standard.py --timing    # time of every rule
```

Exit codes: 0 no violations or `report` mode; 1 violations in `block` mode; 2 invocation or configuration error.

## Configuration

| File | Content |
|---|---|
| `.github/project-standard.json` | `profile` (equal to the `profil` property of the GitHub repository), `mode` (`report` or `block`), `host_independent` (global repository: server paths forbidden), `root_allow` and `case_exempt` (patterns of allowed entries) |
| `.github/standard-exceptions.tsv` | exceptions: rule, path pattern, justification (a line without a justification is an error) |
| `DANACO_PROJECT_STANDARD_HOST_NAMES` | environment variable with the comma-separated host paths and server names checked by `host.paths`; the verification of the Danaco server sets it, so the repository contains no server names |

## Rules

| Identifier | Checks | Pre-commit |
|---|---|---|
| `layout.required` | directories and files required by the profile | no |
| `layout.root-entries` | only entries of the profile pattern and the tools in the root | no |
| `layout.nesting` | no `docs/**/docs`, `deploy/**/deploy`, `deploy/systemd` | yes |
| `naming.language` | English name members (list `polish-members.txt`) | yes |
| `naming.case` | lowercase letters, digits, hyphens, periods and underscores | yes |
| `transient.extension` | no `*.bak`, `*.old`, `*.orig`, `*.tmp`, `*.log`, `*.out` files | yes |
| `transient.name` | no working names (`tmp`, `scratch`, `draft`, `notes`, `test1`, `copy`, `kopia`) | yes |
| `docs.phase-document` | no phase documents (reports, status, plans, briefs, assignments, protocols, dates in names, logs with times) | yes |
| `scripts.unreferenced` | a script outside `tools/`, `scripts/`, `deploy/steps/`, `.githooks/`, `tests/` that nothing refers to | yes |
| `worktree.untracked` | no untracked and unignored files | no |
| `host.paths` | no server paths, host names or account directories in a global repository | yes |
| `headers.required` | the header (three lines of the legal notice and the fields Module, Responsibility, Dependencies, Author, Version, License) and the footer (three comment lines) in every source file, script, configuration file with comments and document; in pre-commit only the changed files | yes |
| `migrations.applied-changed` | the content of a migration (directories `migrations`, `drizzle`, `alembic`, `flyway`, `db/migrate`) that exists in the latest release tag or in `origin/main` does not change and the file does not disappear; the finding names the first changed line and the command that restores the content | yes |

A line marked `standard-ok` is skipped by the content rules.

## Headers and footers

The `headers.required` rule and the `add-headers.py` tool skip by default database migrations (`migrations/**`, `drizzle/**`, `alembic/**`, `flyway/**`, `db/migrate/**`: an applied migration has a checksum, so an added header blocks the deployment), fixtures and test data (`fixtures/**`, `testdata/**`, `seed/**`, `__snapshots__/**`) and data files (`*.csv`, `*.tsv`, `*.ndjson`, `*.jsonl`); the `header_exempt` entries of the configuration are added to this list. The rule also skips files without comments (JSON, `LICENSE`, `NOTICE`), empty files, generated files (the `@generated` or `Code generated … DO NOT EDIT` marker
in the first 12 lines), minified files (a line longer than 3000 characters) and the files of the `header_exempt` field in `.github/project-standard.json`
(fnmatch patterns, for example `vendor/**`, `**/fixtures/**`, `**/*.lock`). The comment syntax follows the file type: `#` (also `CODEOWNERS` and files without an extension in `.githooks/`), `<!-- -->`, `//`, `/* */`, `--`, `{/* */}` (`.mdx`, the header after the front matter block). An `.astro` component has the header as `//` comments at the start of the component script (between the `---` lines) and the footer as `{/* */}` comments at the end of the template.

```text
python3 -I tools/standard/add-headers.py                        # preview: list of files and changes
python3 -I tools/standard/add-headers.py --write               # write: adds the missing header, fields and footer
python3 -I tools/standard/add-headers.py --write src/a.py      # only the given files
```

The `--year`, `--version` and `--date` options set the year of the legal notice and the Version field of new headers. The Responsibility field gets a generic description that
the author of the change refines. The tool reports a file with a foreign legal notice (`Copyright` of another party) for manual correction and does not change it.

---

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
