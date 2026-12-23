<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/conventions/commits.md -->
<!-- Responsibility:   Format of commit messages and DCO sign-off. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          0.1.0, 2026-12-23 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Commits

Commit messages follow [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/), and every
commit carries the DCO sign-off (Developer Certificate of Origin 1.1). The commits of a branch are checked locally by `tools/ci/check-commits.sh` (the `commits`
area of the `tools/git-test/git-test.py` verification at the `pre-push` and `full` levels); no check runs on GitHub.

## Format

```text
<type>(<scope>)[!]: <subject>

<body>

<footers>
Signed-off-by: Full Name <e-mail address>
```

## Type

| Type | Use |
|---|---|
| `feat` | a new capability visible to users or integrators |
| `fix` | a bug fix |
| `perf` | a performance improvement without a change of behavior |
| `refactor` | a code change without a change of behavior |
| `docs` | documentation only |
| `test` | tests only |
| `build` | build configuration, dependencies, packaging |
| `ci` | scripts and configuration of the local checks |
| `style` | formatting only |
| `chore` | maintenance that fits no other type |
| `revert` | reverting an earlier commit; the body names the reverted commit |

## Scope

The scope is the area of the repository from a list: `deps`, `ci`, `docs`, `tools`, `repository`, `release`, or the name of a directory in
`apps/`, `services/` or `packages/`. The scope may be omitted when the change covers many areas; a scope outside the list is rejected by
`tools/ci/check-commits.sh`.

## Subject

- imperative mood in English (`add`, `fix`, `remove`), starting with a lowercase letter, without a trailing period;
- the first line has no length limit; it is the title of the pull request and, after a squash merge, the only commit.

## Body and footers

- the body explains why the change is needed and how it works;
- an incompatible change: `!` after the scope and the footer `BREAKING CHANGE: <description>`;
- references to issues: `Closes: #12`, `Refs: #7`;
- the DCO sign-off is added by `git commit -s`.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
