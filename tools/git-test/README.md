<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           tools/git-test/README.md -->
<!-- Responsibility:   Describes the local full verification: package lookup, levels, areas, configuration, exceptions and the commit status. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          0.1.0, 2026-12-23 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Full local verification

The verification runs on the server; Linux and Windows are built and tested on the machines, and GitHub Actions (disabled by default) serves macOS or the time when the machines are busy in a project that needs it.
The `tools/git-test/git-test.py` script has no checks of its own: it passes the call to the
`danaco_git_test` package (the `danaco-git-test` command), the same library the `GitTest` MCP tool uses. The script is identical in every
Danaco repository. The check areas, the rules and the corpus of injected defects live only in the package (the `danaco-code-mcp` repository, directory
`services/git-test`); a change of the checks reaches all repositories with the next release of the Danaco MCP server.

## Package lookup

| Order | Location | How it runs |
|---|---|---|
| 1 | the `services/git-test/src` directory of the repository that contains the script (the repository that develops the package) | in the script process |
| 2 | the `danaco-git-test` command on `PATH`: a link to the `services/git-test/bin/danaco-git-test` launcher of the production release of the Danaco MCP server | a separate process with the same arguments |

Without the package the script exits with code 2 and the message `git-test: the danaco_git_test package is missing`. Without the `--root` and `--path` options the root is the repository
that contains the script, regardless of the current directory and of the `GIT_*` variables set by the hooks.

## Invocation

```text
python3 -I tools/git-test/git-test.py --level pre-commit   # pre-commit hook: staged changes
python3 -I tools/git-test/git-test.py --level pre-push     # pre-push hook: files changed relative to the base branch, commits, tests affected by the change
python3 -I tools/git-test/git-test.py --level full         # full verification: all areas of the full scope
python3 -I tools/git-test/git-test.py --level release      # full verification with the dependency audit and the flaky tests
python3 -I tools/git-test/git-test.py --level full --post-status   # danaco/git-test commit status for HEAD, required to merge a release
python3 -I tools/git-test/git-test.py --level full --only 5        # only the selected areas, stages or stage numbers
python3 -I tools/git-test/git-test.py --list-areas                 # areas, stages and configuration variables without running anything
```

**Place of execution.** The program has two variants: `vm` (the default) runs test sessions on the machines of the `platforms` field of
`.github/git-test.json` (`linux`, `windows-x64`, `windows-arm64`, `android`), and `github` runs the `.github/workflows/git-test.yml` workflow on GitHub machines.
Tests, compilations, builds and releases run only on a machine or on GitHub: on the server host the program refuses to run programs that leave artifacts
(`cargo`, `go`, `npm`, `pytest`, compilers and similar) with an error that recommends a machine. Only checks without artifacts run on the host (for example `ruff --no-cache`, `shellcheck`, `gitleaks`).
The `github` variant requires a workflow in the repository: only the `danaco-git-test github install` command writes it; the workflow has only the `workflow_dispatch` trigger
(it does not run on push or pull request), and after it is written it requires enabled GitHub Actions and the `DANACO_GIT_TEST_TOKEN` secret. GitHub machine minutes are billed to the organization pool,
so the variant is not a required merge check.

| Option | Meaning | Default |
|---|---|---|
| `--root`, `--path` | a directory in the repository | the root of the script repository |
| `--level` | `pre-commit` (scope `staged`), `pre-push` (`changed`), `full`, `release` | none (scope `full`) |
| `--scope` | an explicit scope: `staged`, `changed`, `full`, `release`; excludes `--level` | `full` |
| `--only` | comma-separated areas, stages or numbers 1–7; replaces the stages of the level and narrows them to the areas of the scope | the stages of the level (table below) |
| `--areas` | comma-separated areas run regardless of the scope | none |
| `--mode` | `report` or `block` (result mode), `check` or `fix` (work mode) | the `mode` field of `.github/git-test.json`, otherwise `block`; `check` |
| `--fix`, `--check` | automatic fixes of the areas or a check only | `--check` |
| `--base` | the base branch of comparisons | `DANACO_CODE_MCP_GIT_TEST_BASE`, the `base` field, `origin/main` |
| `--mutation-scope` | `changed` (files changed relative to the base) or `all` (the whole repository) in the `full` scope | `changed` |
| `--json`, `--format json` | machine-readable result with the fields `passed`, `level`, `result_mode`, `findings_total`, `by_rule`, `results` | text |
| `--post-status`, `--target-url` | `danaco/git-test` commit status and the report address | none |

Exit codes: 0 passed or `report` mode, 1 failure in `block` mode, 2 invocation, configuration or status reporting error, or a missing package.
A missing required program gives a `missing` step (not checked): in `block` mode of the `full` and `release` scopes it is a failure, in the other cases
a warning. A `pre-push` level longer than 60 s gives a warning on the error output.

## Levels and areas

A level without `--only` and `--areas` runs the stages of the "Stages" column, narrowed to the areas that run in the scope of
the level; `--scope` without a level runs all areas of the scope.

| Level | Scope | Files | Stages |
|---|---|---|---|
| `pre-commit` | `staged` | staged changes | static, rules, hollow, config, standard, secrets |
| `pre-push` | `changed` | files changed since the branch point with the base branch and new files | static, ecosystems, rules, deep, hollow, tests, config, standard, secrets |
| `full` | `full` | all tracked files | the `pre-push` stages and race, quality, mutation, migrations, dependencies, names, headers, contracts, properties, property, web |
| `release` | `release` | all tracked files | the `full` stages and flaky and audit |

| Area | Scopes | Check | Programs |
|---|---|---|---|
| `conflicts` | staged, full, release | merge conflict markers | none |
| `config` | staged, full, release | configurability: environment values written in the code, agreement of `.env.example` with the variable reads | none |
| `standard` | staged, full, release | project standard (`tools/standard/check-project-standard.py`) | python3 |
| `secrets` | staged, full, release | secrets in the index or in the commits since the base branch (values hidden) | gitleaks |
| `whitespace` | staged, full, release | whitespace and line endings (`git diff --check`) | git |
| `commits` | changed, full, release | Conventional Commits 1.0.0 and the DCO sign-off (`tools/ci/check-commits.sh`) | bash, git |
| `dead-code` | staged, full, release | dead Python code in Python components, confidence of at least 80 percent | vulture |
| `shell-tests` | changed, full, release | shell tests of the repository (`tests/run-all.sh`) | bash |
| `changed-tests` | changed | tests affected by the change relative to the base branch | danaco-quality-check |
| `quality` | full, release | coverage of the changed lines and the mutation score (the `quality` field) | danaco-quality-check |
| `property-tests` | full, release | tests with the `property` marker (Hypothesis), tests of the contract directories, Schemathesis against OpenAPI | pytest, schemathesis |
| `rules-length`, `rules-versions`, `rules-comments` | staged, full, release | code length and complexity, header versions, formal comments | none |
| `rules-duplicates`, `rules-directories`, `rules-graph`, `rules-documentation` | full, release | duplicated code, directory layout, import graph with cycles, documentation freshness | none |
| `static-deep` | staged, full, release | strict types and defect patterns | ruff, mypy, tsc, oxlint, go, staticcheck, cargo, squawk, sqlfluff |
| `tests` | full, release | failed tests with the location of the defect in the code | pytest, vitest, go, cargo |
| `race` | full, release | Go data races | go |
| `hollow` | staged, full, release | tests without assertions, with a tautology or with a snapshot only | none |
| `mutation` | full, release | surviving mutants (`full` scope: files changed relative to the base; `release` and `--mutation-scope all`: the whole repository) | mutmut, go-mutesting, cargo-mutants, vitest |
| `migrations` | full, release | PostgreSQL migrations in both directions on a temporary cluster | initdb, pg_ctl, psql |
| `flaky` | release | tests with a varying result over repetitions | pytest |
| `dependencies` | full, release | undeclared, unused and inconsistent dependencies | none |
| `names`, `headers` | staged, full, release | names with Polish members, file headers | none |
| `contracts` | full, release | agreement of OpenAPI with the implementation | none |
| `properties` | full, release | properties of Python functions (exceptions, hangs, result type) | pytest, hypothesis |
| `ecosystems` | staged, full, release | detected languages, missing tools, language rules | per language |
| `runtime-host` | full, release | paths of systemd units and host configuration files | none |
| `runtime`, `seo` | full, release | the application in headless Chromium (console, requests, WCAG), SEO and Lighthouse | node, Playwright, axe-core, lighthouse |

The areas that run the tests and programs of the project (`tests`, `race`, `mutation`, `flaky`, `migrations`, `properties`, `quality`, `property-tests`,
`changed-tests`, `shell-tests`) run with their own temporary directory of the run (`TMPDIR`, `TEMP`, `TMP`). The `tests.leaves-no-files` rule reports every
file and directory left in that directory after the run, every new untracked file in the repository and every new entry in the project directory.

## Stages and stage numbers (`--only`)

| Stage | Areas |
|---|---|
| `static` | `conflicts`, `whitespace`, `commits`, `dead-code` |
| `deep` | `static-deep` |
| `rules` | all `rules-*` areas |
| `tests` | `tests`, `changed-tests`, `shell-tests` |
| `property` | `property-tests` |
| `web` | `runtime`, `seo` |

Numbers: 1 `static`, `ecosystems`, `rules`, `deep`, `names`, `headers`; 2 `tests`, `race`; 3 `quality`, `hollow`, `mutation`, `flaky`;
4 `migrations`, `dependencies`, `contracts`, `properties`, `property`, `web`; 5 `config`; 6 `standard`, `secrets`; 7 `audit`.
The other stage names are area names.

## Commit status

`--post-status` reports the `danaco/git-test` status (state `success` or `failure`, description up to 140 characters) for the HEAD commit with `gh api`
in the GitHub repository of the `origin` remote address. The status requires the `full` or `release` level without `--only` and `--areas` and a working tree without
uncommitted changes; every obstacle gives code 2. A failed result gets the state `failure`, never `success`. The command `danaco-repository-release`
reads this status: with `mode` `block` a failed verification stops the release, and with `report` or with the explicit option
`--accept-failed-checks REASON` (a decision of Danaco Official, with a reason) the result is a warning written to the release notes.

## Configuration

| `.github/git-test.json` field | Meaning | Default |
|---|---|---|
| `mode` | `report` (result without blocking) or `block` | `block` |
| `base` | the base branch of change comparisons | `origin/main` |
| `step_timeout` | time limit of one program in seconds | 900 |
| `quality.coverage`, `quality.mutation` | thresholds of the `quality` area in percent | 100 and 90 |
| `components` | list of components `{"path", "stack"}`; without it the components follow from the `pyproject.toml`, `requirements.txt`, `package.json`, `go.mod`, `Cargo.toml` files | detection |
| `contract` | `directories` (contract directories), `openapi` (schema file), `base_url_variable` (variable with the address of the running application for Schemathesis) | `["contracts"]`, none, none |
| `configurability` | `config_modules`, `external_variables`, `ignore`, `env_prefix` of the `config` area | area values |
| `areas.<area>` | thresholds and paths of the area, for example `areas.dead-code.min_confidence`, `areas.property-tests.property_marker` | area values |

The `DANACO_CODE_MCP_GIT_TEST_<NAME>` environment variables take precedence over the file: `PROGRAMS_DIR` (program directories before `PATH`), `REMOTE_URL`,
`REMOTE_TOKEN_FILE`, `REMOTE_TOOL` and `REMOTE_TIMEOUT` (remote program provider), `STEP_TIMEOUT`, `BASE`, `WORKDIR`, `PLUGINS` and
`AREA_<AREA>_<KEY>` (override of the `areas.<area>.<key>` field). `--list-areas` prints the full list with descriptions and defaults.

## Exceptions

The exceptions are in `.github/git-test-exceptions.tsv`: rule (or `*`), path pattern, fragment of the finding text (may be empty) and justification.
A line without a justification is a verification error (`config.exceptions`).

---

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
