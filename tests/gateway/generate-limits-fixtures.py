# (c) 2026 Danaco Official. All rights reserved.
# Danaco Code
# Version: 1.1.0
#
# Generator wzorców pomiaru limitów kont: wyniki evaluate_response i utilization oryginalnej bramy.
# Użycie: python3 -B -I generate-limits-fixtures.py <katalog-biblioteki-bramy> <plik-wyjściowy>

import json
import sys

sys.path.insert(0, sys.argv[1].rstrip("/").rsplit("/", 1)[0])
from danaco_api_gateway import gateway_timeout_accounts as ta  # noqa: E402

RL = "anthropic-ratelimit-unified-"
NOW = 1_800_000_000.0
cases = [
    (200, {RL + "5h-utilization": "0.25", RL + "5h-reset": str(NOW + 100), RL + "7d-utilization": "0.5", RL + "7d-reset": str(NOW - 5), RL + "reset": str(NOW + 100)}, ["", ""]),
    (429, {RL + "5h-status": "rejected", RL + "5h-reset": str(NOW + 300), RL + "5h-utilization": "1.0"}, ["rate_limit_error", "limit"]),
    (429, {"retry-after": "30"}, ["", ""]),
    (401, {}, ["authentication_error", "bad"]),
    (403, {}, ["permission_error", "Organization disabled"]),
    (403, {}, ["permission_error", "model"]),
    (500, {}, ["", ""]),
    (400, {RL + "status": "rejected", RL + "reset": str(NOW + 50), RL + "representative-claim": "seven_day"}, ["", ""]),
]
out = []
for status, headers, error in cases:
    entry = ta.evaluate_response(status, headers, NOW, (401, 403), tuple(error))
    out.append({"status": status, "headers": headers, "error": error, "entry": entry, "utilization": ta.utilization(entry, NOW)})
with open(sys.argv[2], "w", encoding="utf-8") as handle:
    json.dump({"now": NOW, "cases": out}, handle, ensure_ascii=False, indent=1)
print("ok", len(out))
