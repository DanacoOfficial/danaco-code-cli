# (c) 2026 Danaco Official. All rights reserved.
# Danaco Code
# Version: 1.1.0
#
# Generator scenariusza puli kont: wykonuje losowy, ale ustalony ziarnem ciąg operacji na
# oryginalnej klasie AccountPool i zapisuje operacje z wynikami do pliku wyjściowego original-pool.json.
# Użycie: python3 -B -I generate-pool-fixtures.py <katalog-biblioteki-bramy> <plik-wyjściowy>

import json
import os
import random
import shutil
import sys
import tempfile
from types import SimpleNamespace

sys.path.insert(0, sys.argv[1])
import gateway_account_rotation as rot  # noqa: E402

RL = "anthropic-ratelimit-unified-"
directory = tempfile.mkdtemp(prefix="danaco-pool-")
for name in ("account-1", "account-2", "account-3", "account-4", "account-5", "account-10", "readme", "account-0"):
    open(os.path.join(directory, name), "w").close()

clock = {"now": 1_800_000_000.0}
settings = SimpleNamespace(balance_inflight_weight=0.01, main_session_reserve_threshold=0.9,
                           main_session_reserve_max_share=0.5, main_session_idle_s=3600,
                           replace_status_codes=(401, 403), unknown_reset_initial_s=60,
                           unknown_reset_max_s=3600, exclusion_max_s=35 * 86400)
pool = rot.AccountPool(directory, settings, clock=lambda: clock["now"])

rng = random.Random(20261118)
names = ["account-1", "account-2", "account-3", "account-4", "account-5", "account-10"]
sessions = ["sess-aaaaaaaa", "sess-bbbbbbbb", "sess-cccccccc", "sess-dddddddd", None]
models = ["claude-haiku-4-5", "claude-sonnet-4-5", "claude-opus-4-1", None]
header_variants = [{}, {"retry-after": "30"}, {"retry-after": "900"},
                   {RL + "status": "rejected", RL + "reset": "%RESET%", RL + "representative-claim": "five_hour"},
                   {RL + "opus-status": "rejected", RL + "opus-reset": "%RESET%", RL + "opus-utilization": "1"},
                   {RL + "5h-status": "rejected", RL + "5h-reset": "%RESET%", RL + "5h-utilization": "1"}]
errors = [("", ""), ("permission_error", "no access to model"), ("permission_error", "organization disabled"), ("api_error", "x")]
steps = []


def utils_value():
    return {n: round(rng.random(), 3) for n in rng.sample(names, rng.randint(0, 5))}


def snap():
    s = pool.snapshot()
    return {"exclusions": s["exclusions"], "inflight": s["inflight"], "main": s["main_sessions"]}


for index in range(500):
    op = rng.choice(["pick", "pick", "pick", "accepted", "reject", "reject", "acquire", "release", "advance",
                     "advance", "touch", "expire", "clear", "clear_model", "next_return", "restore"])
    step = {"op": op}
    if op == "pick":
        step.update(role=rng.choice(["main", "background"]), session=rng.choice(sessions), model=rng.choice(models),
                    utils=utils_value(), tried=sorted(rng.sample(names, rng.randint(0, 2))))
        step["order"] = pool.order(step["role"], step["session"], step["model"], step["utils"], set(step["tried"]))
        step["result"] = pool.pick(step["role"], step["session"], step["model"], step["utils"], set(step["tried"]))
    elif op == "accepted":
        step.update(account=rng.choice(names), role=rng.choice(["main", "background"]), session=rng.choice(sessions))
        pool.accepted(step["account"], step["role"], step["session"])
    elif op == "reject":
        headers = {k: (v.replace("%RESET%", str(clock["now"] + rng.randint(10, 20000))) if isinstance(v, str) else v)
                   for k, v in rng.choice(header_variants).items()}
        step.update(account=rng.choice(names), status=rng.choice([401, 403, 429, 429, 429, 500]), headers=headers,
                    model=rng.choice(models), error=list(rng.choice(errors)))
        e = pool.reject(step["account"], step["status"], headers, step["model"], tuple(step["error"]))
        step["result"] = {"kind": e.kind, "model": e.model, "window": e.window, "infinite": e.until == float("inf"),
                          "until": None if e.until == float("inf") else e.until}
    elif op == "acquire":
        step["account"] = rng.choice(names)
        pool.acquire(step["account"])
    elif op == "release":
        step["account"] = rng.choice(names)
        pool.release(step["account"])
    elif op == "advance":
        step["seconds"] = rng.choice([1, 5, 30, 120, 700, 4000])
        clock["now"] += step["seconds"]
    elif op == "touch":
        step["session"] = rng.choice(sessions)
        pool.touch_main(step["session"])
    elif op == "expire":
        step["result"] = sorted(a + "|" + e.model + "|" + e.kind for a, e in pool.expire())
    elif op == "clear":
        step["account"] = rng.choice(names)
        step["result"] = len(pool.clear(step["account"]))
    elif op == "clear_model":
        step.update(account=rng.choice(names), model=rng.choice(models[:3]))
        step["result"] = len(pool.clear_model(step["account"], step["model"]))
    elif op == "next_return":
        step["model"] = rng.choice(models)
        step["result"] = pool.next_return(step["model"])
    elif op == "restore":
        step.update(account=rng.choice(names), until=clock["now"] + rng.randint(-50, 500),
                    kind=rng.choice(["limit", "unknown", "replace", "denied"]), model=rng.choice(["", "claude-opus-4-1"]))
        pool.restore(step["account"], step["until"], step["kind"], None, step["model"], 0.0)
    step["snapshot"] = snap()
    step["replace"] = pool.replace_accounts()
    step["excluded"] = [pool.excluded(n, "claude-opus-4-1") for n in names]
    steps.append(step)

result = {"accounts": pool.accounts(), "start": 1_800_000_000.0, "steps": steps}
with open(sys.argv[2], "w", encoding="utf-8") as handle:
    json.dump(result, handle, ensure_ascii=False)
shutil.rmtree(directory)
print("ok", len(steps), "steps", sorted({s["op"] for s in steps}))
