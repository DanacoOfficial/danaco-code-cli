#!/usr/bin/env bash
# Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
# Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
# https://github.com/DanacoOfficial | support@danaco-group.pl
#
# Module:           tools/ci/check-commits.sh
# Responsibility:   Checks Conventional Commits and DCO sign-off of a range of commits.
# Dependencies:     git
# Author:           Danaco Official
# Version:          0.1.0, 2026-12-23
# License:          see the LICENSE file or https://www.danaco-group.pl

# Check of the commits of a range: Conventional Commits 1.0.0 (type, area from the list, subject without a length limit) and the DCO sign-off.
# The area is optional; when given, it is one of the fixed areas (AREAS) or the name of a directory in apps/, services/ or packages/.
# The DCO sign-off (Signed-off-by) need not match the author of the commit, because a squash merge on GitHub may set the author to the address of the account.
# Usage: check-commits.sh BASE HEAD or check-commits.sh --message FILE (commit-msg hook).
set -euo pipefail

readonly AREAS="deps ci docs tools repository release"
pattern='^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\(([a-z0-9._-]+)\))?!?: [^ ].*$'
failures=0

root=$(git rev-parse --show-toplevel)
areas=" $AREAS "
for directory in "$root"/apps/*/ "$root"/services/*/ "$root"/packages/*/; do
  [ -d "$directory" ] || continue
  areas="$areas$(basename "$directory") "
done

check_message() {
  local label=$1 message=$2 subject area
  subject=$(head -n 1 <<<"$message")
  if ! grep -Eq "$pattern" <<<"$subject"; then
    echo "$label: subject does not follow Conventional Commits 1.0.0: $subject" >&2
    failures=$((failures + 1))
  else
    area=$(sed -nE 's/^[a-z]+\(([a-z0-9._-]+)\).*/\1/p' <<<"$subject")
    if [ -n "$area" ] && [[ "$areas" != *" $area "* ]]; then
      echo "$label: area '$area' is not in the list ($(xargs <<<"$areas")): $subject" >&2
      failures=$((failures + 1))
    fi
  fi
  if ! grep -Eq '^Signed-off-by: .+ <.+>$' <<<"$message"; then
    echo "$label: missing DCO sign-off (Signed-off-by); use git commit -s" >&2
    failures=$((failures + 1))
  fi
}

if [ "${1:-}" = --message ]; then
  message=$(git stripspace --strip-comments <"${2:?message file}")
  if ! grep -Eq '^(Merge|Revert) ' <<<"$message"; then
    check_message commit-msg "$message"
  fi
else
  base=${1:?base of the range}
  head=${2:?head of the range}
  for commit in $(git rev-list --no-merges "$base..$head"); do
    check_message "commit $commit" "$(git log -1 --format=%B "$commit")"
  done
fi

if [ "$failures" -ne 0 ]; then
  exit 1
fi
echo "check-commits: commits are valid"

# Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
# Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
# Support: support@danaco-group.pl
