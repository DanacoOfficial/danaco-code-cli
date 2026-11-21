# Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
# (c) 2026 Danaco Official. All rights reserved.
# Danaco Code
# Version: 1.1.0
#
# Generator przypadków modułu reports: zapisuje cases-reports.json dla nagrywania pierwowzoru.

import json, os

cases = []
NOW = 1_700_000_000.0


def add(fn, args=None, **kw):
    cases.append(dict(fn=fn, args=args if args is not None else [], **kw))


def usage(i=0, o=0, cr=0, cc=0, w5=None, w1=None):
    u = {"input_tokens": i, "output_tokens": o, "cache_read_input_tokens": cr, "cache_creation_input_tokens": cc}
    if w5 is not None or w1 is not None:
        u["cache_creation"] = {"ephemeral_5m_input_tokens": w5 or 0, "ephemeral_1h_input_tokens": w1 or 0}
    return u


def line(mid, model, u, kind="assistant", extra=None):
    d = {"type": kind, "message": {"id": mid, "model": model, "usage": u, "content": []}, "timestamp": "2026-11-18T10:20:30Z"}
    if extra:
        d["message"].update(extra)
    return json.dumps(d, ensure_ascii=False)


def tool_line(name, inp, stamp="2026-11-18T10:20:30Z"):
    return json.dumps({"type": "assistant", "timestamp": stamp, "message": {"id": "t", "model": "claude-opus-5-5", "usage": usage(1, 1),
                                                                         "content": [{"type": "text", "text": "x"}, {"type": "tool_use", "name": name, "input": inp}]}}, ensure_ascii=False)


# Ta sekcja dotyczy tematu „Drobne funkcje”.
for v in ["", "  a   b\n c  ", "x" * 200, "ąę" * 100, None, 12, 3.5, ["a", "b"], {"k": "v"}, "ab", "abc", "a b c d e f g h"]:
    for n in (1, 5, 90):
        add("shorten", [v, n])
for v in [0, 0.125, 0.135, 2.675, 1234.5, 1e-9, -0.001, -0.0, 0.005, 0.015, 0.025, 12345678.915, 1.005, 100, 5, 1e21, 0.4999999, 0.5, 1.5, 2.5, 99.995]:
    add("usd", [v])
for a in ["3", "1,5", "0", "-1", "721", "720", "abc", "  2  x", "", "1e1", "١٢", "1_0", "inf", "nan", ".5", "5.", "1.", "+3", "3 4", "0,0001", "1__0", "_1", "1_", "0x10", "1e", "1e+2"]:
    add("hours", [a])
for v in [0, 1234, 1234567, -1234567, 12.9, -12.9, True, "12", " 7 ", "²", None, [1], 10**15, 999, 1000]:
    add("number_text", [v])
for v in [0.5, 0.125, 0.135, 1, None, True, "x", 0.005, 0.015, 0.025, 0.035, 2.5, 1e-9, -0.5, 0.995, 0.996, 1.005, False, [1], {}]:
    add("percent", [v])
for epoch in [None, "x", True, NOW - 5, NOW, NOW + 59, NOW + 3600, NOW + 86400, NOW + 90061, NOW + 86399.9, NOW + 100 * 86400, NOW + 0.5, False, 0, NOW + 5400.7]:
    add("renewal", [epoch, NOW])

# Ta sekcja dotyczy tematu „Widoki kont”.
VIEW = {"month": "2026-11", "day": "2026-11-18", "ledger_since": "2026-11-02", "accounts": {
    "b-konto": {"state": "ok", "util_7d": 0.1234, "reset_7d": NOW + 90000, "http": 200, "checked_at": NOW - 600,
                "month": {"requests": 5, "unknown_requests": 2, "input_tokens": 1000000, "output_tokens": 50000, "cache_read_input_tokens": 12345, "cache_creation_input_tokens": 777},
                "month_models": {"claude-opus-5-5": {"input_tokens": 1000000, "output_tokens": 50000, "cache_read_input_tokens": 12345, "cache_creation_input_tokens": 777},
                                 "claude-sonnet-5-5": {"input_tokens": 10}, "x": 5}},
    "a-konto": {"state": "limited", "reset": NOW + 3700, "reset_7d": NOW + 99999, "util_7d": 1.0, "http": 429, "detail": "limit tygodniowy", "checked_at": NOW - 60.5,
                "month": {"requests": 0}, "day": {"requests": 3}},
    "c-konto": "nie-slownik",
    "d-konto": {"state": "weird", "checked_at": True},
}}
EMPTY_VIEW = {"month": "2026-11", "accounts": {}}
add("monthly_line", [VIEW])
add("monthly_line", [EMPTY_VIEW])
add("monthly_line", [{"month": "", "accounts": {"x": {"month": {"requests": 1}, "month_models": {}}}, "ledger_since": "2026-12-01"}])
add("monthly_line", [{"accounts": {"x": {"month": {"requests": 1, "unknown_requests": "3"}}}}])
add("period_note", [VIEW, "month"])
add("period_note", [VIEW, "day"])
add("period_note", [{"accounts": {}, "day": "2026-11-18", "ledger_since": "2026-11-18"}, "day"])
add("period_note", [{"accounts": {}, "month": "2026-11", "ledger_since": "2026-11-01"}, "month"])
add("period_totals", [VIEW, "month"])
add("period_totals", [VIEW, "day"])
add("usage_cost", [{"claude-opus-5-5": {"input_tokens": 1000, "output_tokens": 500}, "inne-nieznane": {"input_tokens": 1000}, "haiku": {"input_tokens": 3, "cache_creation_input_tokens": 9}, "z": 3}, None])
add("usage_cost", [{}, None])
for status, body, name in [(200, json.dumps(VIEW), "ok"), (200, json.dumps(EMPTY_VIEW), "empty"), (404, "", "404"), (500, "x", "500"), (200, "nie json", "nonjson"),
                           (200, "[1,2]", "list"), (200, '{"accounts": 5}', "accounts-not-dict"), (302, "", "redirect"), (200, '{"accounts": {"a": {"state": "ok", "util_7d": 0.5}}}', "min")]:
    add("accounts_row", [NOW], gateway={"status": status, "body": body}, id="accounts-row-" + name)
    add("accounts_view", [NOW], gateway={"status": status, "body": body}, id="accounts-view-" + name)
add("accounts_row", [NOW], gateway={"status": 200, "body": json.dumps(VIEW), "no_credential": True}, id="accounts-no-credential")
add("accounts_row", [NOW], gateway={"status": 200, "body": json.dumps(VIEW), "wrong_host": True}, id="accounts-wrong-host")
add("accounts_row", [NOW], id="accounts-no-env")
add("accounts_view", [NOW], gateway={"status": 200, "body": json.dumps({"accounts": {"x": {"state": "ok", "checked_at": NOW - 7200.5}}, "month": "2026-11"}), }, id="accounts-view-measured")

# Ta sekcja dotyczy tematu „Koszt”.
files = {}
opus = "claude-opus-5-5"
files["t/sess.jsonl"] = "\n".join([line("m1", opus, usage(1000, 10)), line("m1", opus, usage(1000, 500, 200, 300, 100, 200)), line("m2", "claude-sonnet-5-5", usage(10, 5)),
                                   line("m3", "weird-model-x", usage(100, 100)), line("m4", "<synthetic>", usage(5, 5)), "niepoprawny json", line("m5", "haiku", usage(1, 2)),
                                   line("m6", opus, usage(7, 7), kind="user")]) + "\n"
files["t/sess/subagents/agent-abcdef1234567.jsonl"] = line("s1", opus, usage(500, 500)) + "\n"
files["t/sess/subagents/zzz.jsonl"] = line("s2", "claude-sonnet-5-5", usage(50, 50)) + "\n"
files["agents/001/agent.json"] = json.dumps({"role": "recenzent", "koszt_usd": 1.5})
files["agents/001/przebieg.jsonl"] = line("a1", opus, usage(10, 10)) + "\n"
files["agents/002/agent.json"] = json.dumps({"rola": "wykonawca", "koszt_usd": 2})
files["agents/003/agent.json"] = "nie json"
files["agents/003/przebieg.jsonl"] = ""
files["agents/004/agent.json"] = json.dumps({"koszt_usd": True})
files["agents/010/agent.json"] = json.dumps({"koszt_usd": 0})
files["agents/abc/agent.json"] = "{}"
add("subagents", ["{SB}/t/sess.jsonl"], files=files)
add("subagents", [""], files=files)
add("subagents", ["{SB}/t/sess"], files=files)
add("background_agents", ["{SB}/agents"], files=files)
add("background_agents", ["{SB}/nope"], files=files)
add("background_agents", [""], files=files)
add("cost_rows", ["{SB}/t/sess.jsonl", "{SB}/agents"], files=files)
add("cost_rows", ["{SB}/t/sess.jsonl", ""], files=files)
add("cost_rows", ["{SB}/nope.jsonl", ""], files=files)
add("cost_rows", ["", ""], files=files)
rows = [{"rola": "okno", "model": "m", "turns": 2, "tokens": 30, "usd": 1.25}, {"rola": "podagent x", "model": "m", "turns": 1, "tokens": 5, "usd": 0.5}]
add("total", [rows])
add("total", [[]])
add("total", [[{"rola": "agent", "model": "m", "turns": 1, "tokens": 5, "usd": 0.0}]])
for gw in (None, {"status": 200, "body": json.dumps(VIEW)}):
    add("cost_text", ["{SB}/t/sess.jsonl", "{SB}/agents", NOW], files=files, gateway=gw)
    add("cost_text", ["", "", NOW], files=files, gateway=gw)
add("cost_text", ["{SB}/t/sess.jsonl", "", NOW], files={"t/sess.jsonl": line("m1", opus, usage(1000, 10)) + "\n"}, gateway={"status": 200, "body": json.dumps(VIEW)}, id="cost-single")
sess_env = {"DANACO_SESSION": "{SB}/sess/2026-11-18-abcd1234"}
add("write_cost_report", ["abcd1234efgh", "{SB}/t/sess.jsonl", "{SB}/agents", "limit"], files=files, env=sess_env, dirs=["sess/2026-11-18-abcd1234"], written="2026-11-18-abcd1234/raport-koszt.md",
    gateway={"status": 200, "body": json.dumps(VIEW)})
add("write_cost_report", ["abcd1234efgh", "{SB}/t/sess.jsonl", "", ""], files=files, env=sess_env, dirs=["sess/2026-11-18-abcd1234"], written="2026-11-18-abcd1234/raport-koszt.md")
add("write_cost_report", ["zzzz9999", "{SB}/t/sess.jsonl", "", ""], files=files, env={"DANACO_SESSIONS_ROOT": "{SB}/none"})

# Ta sekcja dotyczy tematu „Dziennik odmów i raport”.
log = "\n".join([json.dumps({"sesja": "S1", "zdarzenie": "odmowa", "czas": "2026-11-18T10:00:00+00:00"}), json.dumps({"sesja": "S1", "zdarzenie": "odmowa", "czas": "2026-11-18T12:00:00+00:00"}),
                 json.dumps({"sesja": "S2", "zdarzenie": "odmowa", "czas": "2026-11-18T12:00:00+00:00"}), json.dumps({"sesja": "S1", "zdarzenie": "inne", "czas": "2026-11-18T12:00:00+00:00"}),
                 "zła \"odmowa\" S1", json.dumps({"sesja": "S1", "zdarzenie": "odmowa", "czas": "nie czas"}), json.dumps({"sesja": "S1", "zdarzenie": "odmowa"})]) + "\n"
rf = {"log.jsonl": log, "log.jsonl.1": log}
for since in (0, 1763460000.0 + 3600 * 24 * 365 * 0.0, 1779000000.0, 4e9):
    add("refusals", ["{SB}/log.jsonl", "S1", since], files=rf)
add("refusals", ["{SB}/nolog.jsonl", "S1", 0])
add("refusals", ["{SB}/log.jsonl", "S1", 0], files={"log.jsonl": {"bytes_hex": "22 6f 64 6d 6f 77 61 22 53 31 ff".replace(" ", "")}}, id="refusals-bad-utf8")
add("refusals", ["{SB}/log.jsonl", "S1", 0], files={"log.jsonl": '["odmowa", "S1"]\n'}, id="refusals-list-entry")
tail = "\n".join([tool_line("Read", {"file_path": "/a/b.txt"}), tool_line("Bash", {"command": "ls   -la\n  /tmp " + "x" * 100}, "2026-11-18T11:22:33Z"), "{\"nic\": 1}", "śmieci"]) + "\n"
add("last_action", ["{SB}/tr.jsonl"], files={"tr.jsonl": tail})
add("last_action", ["{SB}/tr.jsonl"], files={"tr.jsonl": tool_line("Grep", {"pattern": "p", "description": "d"}) + "\n" + "bez tool_use\n"})
add("last_action", ["{SB}/tr.jsonl"], files={"tr.jsonl": tool_line("Task", {"description": "opis"}, "")})
add("last_action", ["{SB}/tr.jsonl"], files={"tr.jsonl": tool_line("Edit", {}, "2026")})
add("last_action", ["{SB}/nope.jsonl"])
add("last_action", ["{SB}/tr.jsonl"], files={"tr.jsonl": '{"x": "tool_use"}\n'})
add("last_action", ["{SB}/tr.jsonl"], files={"tr.jsonl": {"bytes_hex": "7b22746f6f6c5f757365 22 ff7d".replace(" ", "")}})
add("last_action", ["{SB}/tr.jsonl"], files={"tr.jsonl": ('x' * 300000 + "\n" + tool_line("Read", {"file_path": "/k"}) + "\n")})

STATE = {"praca": {"wlaczona": True, "od": "2026-11-18T10:00:00+00:00", "zlecenie": "  Zrób  to\nszybko  ", "dowod": {"punkty": [{"stan": "zaliczony"}, {"stan": "oczekuje"}, {"stan": "zaakceptowany"}], "etap": "wykonanie"}},
         "agenci": {"dowod": {}}}
STATE2 = {"praca": {"wlaczona": False, "od": ""}, "agenci": {"dowod": {"punkty": [{"stan": "oczekuje"}], "etap": "plan"}}}
SESS = "abcd1234ef"
rv_files = dict(files)
rv_files.update({"log.jsonl": log, "sess/2026-11-18-abcd1234/nadzor-raport.md": "- a\n- b\nx\n- c\n", "sess/2026-11-18-abcd1234/current-report.md": "x",
                 "sess/2026-11-18-abcd1234/README.md": "# T\n## Cel \nCel z README\ndruga\n## Inne\n", "tr.jsonl": tail})
rv_env = {"DANACO_SESSION": "{SB}/sess/2026-11-18-abcd1234"}
add("report_view", [STATE, SESS, "", "{SB}/tr.jsonl", "{SB}", "{SB}/log.jsonl", 3, "{SB}/agents", 1763499999.0], files=rv_files, env=rv_env, dirs=["sess/2026-11-18-abcd1234"], id="report-1")
add("report_view", [STATE, SESS, "2", "{SB}/tr.jsonl", "{SB}", "{SB}/log.jsonl", 0, "", 1763499999.0], files=rv_files, env=rv_env, id="report-hours")
add("report_view", [STATE2, SESS, "1,5", "", "", "{SB}/log.jsonl", 1, "", 1763499999.0], files=rv_files, env=rv_env, id="report-state2")
add("report_view", [STATE2, SESS, "zła", "", "", "{SB}/log.jsonl", 0, "", 1763499999.0], files=rv_files, env={"DANACO_SESSIONS_ROOT": "{SB}/none"}, id="report-no-session")
add("report_view", [STATE, SESS, "", "{SB}/tr.jsonl", "{SB}/nodir", "{SB}/log.jsonl", 2, "", 1763499999.0], files=dict(rv_files, **{"sess/2026-11-18-abcd1234/cel.md": "# nagłówek\n\nCel z pliku\ndalej\n"}), env=rv_env, id="report-goal-file")
add("report_view", [{"praca": {"zlecenie": "tylko zlecenie"}, "agenci": {}}, SESS, "", "", "", "{SB}/log.jsonl", 0, "", 1763499999.0], files={"log.jsonl": ""}, env={"DANACO_SESSION": "{SB}/sess/2026-11-18-abcd1234"},
    dirs=["sess/2026-11-18-abcd1234"], id="report-task")
add("report_view", [{"praca": {}, "agenci": {}}, SESS, "", "", "", "{SB}/log.jsonl", 0, "", 1763499999.0], files={"log.jsonl": ""}, env={"DANACO_SESSION": "{SB}/sess/2026-11-18-abcd1234"},
    dirs=["sess/2026-11-18-abcd1234"], id="report-none")

# Ta sekcja dotyczy tematu „Sesje”.
SESSIONS = """Serwer danaco-nexus (2026-11-18)
AKTYWNE
Sesja abcdef123456789
  projekt: danaco-code
  stan: aktywna (5 min)
  ostatnia aktywność: 2026-11-18 10:00:00 UTC
  opis pracy: Praca nad   hookami
Sesja 1234567890abcdef
  repozytorium: /danaco-nexus/danaco-projects/x (git)
  stan: bezczynna
  nazwa: Nazwa sesji
PRZERWANE LIMITEM KONTA:
Sesja ffffffffffff
  katalog roboczy: /srv/a/b/
  stan: przerwana limitem
Sesja
  id: zły
"""
for filt in ("", "aktywne", "AKTYWNE ", "limit", "xyz"):
    add("sessions_hash", [SESSIONS.replace("Sesja\n  id: zły\n", ""), filt])
add("sessions_hash", [SESSIONS, ""], id="sessions-index-error")
add("sessions_hash", ["", ""])
add("sessions_hash", ["", "limit"])
add("sessions_hash", [None, None])
add("sessions_hash", ["Serwer x\nbrak sesji", "aktywne"])
add("sessions_hash", ["AKTYWNE:\nSesja a1\n  stan: x\nSesja a2\n  : pusty klucz\n", ""])

for index, case in enumerate(cases):
    g = case.get("gateway")
    if g is not None:
        with open(os.path.join("gw", "%d.json" % index), "w", encoding="utf-8") as f:
            json.dump(g, f)
with open("cases-reports.json", "w", encoding="utf-8") as f:
    json.dump(cases, f, ensure_ascii=False)
print(len(cases))
