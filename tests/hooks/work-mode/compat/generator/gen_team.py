# Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
# (c) 2026 Danaco Official. All rights reserved.
# Danaco Code
# Version: 1.1.0
#
# Generator przypadków modułu team: zapisuje cases-team.json dla nagrywania pierwowzoru.

import json

cases = []
T0 = 1763460000.25


def add(fn, args=None, **kw):
    cases.append(dict(fn=fn, args=args if args is not None else [], **kw))


ENV = {"DANACO_SESSIONS_ROOT": "{SB}/sessions", "DANACO_WORK_STATE": "{SB}/state", "DANACO_WORK_ORDERS_DIR": "{SB}/orders", "DANACO_SESSION": "{SB}/sessions/acc/2026-11-18-abcd1234"}
DIRS = ["sessions/acc/2026-11-18-abcd1234", "state", "orders", "wm/contracts"]
SCHEMA = {"type": "object", "required": ["version", "session", "team", "orders"], "properties": {"version": {"type": "integer"}, "session": {"type": "object", "required": ["id", "account", "status"], "properties": {"id": {"type": "string"}, "account": {"type": "string"}, "status": {"type": "string", "enum": ["working", "idle", "stopped"]}}},
          "team": {"type": "object"}, "orders": {"type": "array", "items": {"type": "object", "required": ["id", "state"], "properties": {"id": {"type": "integer"}, "state": {"type": "string", "enum": ["starting", "working", "ready", "done", "error", "stopped"]}}}}}}
BASE_FILES = {"wm/contracts/work-orders.schema.json": json.dumps(SCHEMA), "wm/limits.json": json.dumps({"team": {"usd": 25}}), "wm/roles.json": json.dumps({"roles": {"researcher": {"effort": "high"}, "extra": {"label": "dodatkowa", "type": "x"}}, "team": {"default_roles": ["researcher", "executor", "nope"], "debugger_delay_s": 10}})}


def agent(nr, role="executor", state="gotowy", **extra):
    d = {"nr": nr, "rola": role, "rola_nazwa": role + "-n", "stan": state, "opis": "opis agenta " + str(nr), "model": "claude-sonnet-5-5", "effort": "medium", "max_turns": 50, "budget_usd": 8, "tur": 3,
         "write_scope": ["src/a"], "worktree": {"path": "/wt/%d" % nr, "branch": "wykonawca-%d" % nr, "base": "abcdef1234567890"}, "start": "2026-11-18T09:00:00Z", "koniec": T0 - 100, "_koszt": 1.23456}
    d.update(extra)
    return d


def spec(**kw):
    s = {"agents": [], "short": {"claude-sonnet-5-5": "sonnet", "claude-opus-5-5": "opus"}, "git": {}, "launch": {"nr": 9, "worktree": {"branch": "debugowanie/9"}}, "roles": {"badacz": "researcher", "wykonawca": "executor"}, "message_result": {}}
    s.update(kw)
    return json.dumps(s)


# Ta sekcja dotyczy tematu „Parse i konfiguracja”.
for arg in ["", "   ", "zadanie", "[zadanie]", "[zadanie]+[10]", "[zadanie]+[12,5 USD]+[uwagi]", "[zadanie]+[$5]", "[zadanie]+[abc]", "[zadanie]+[0]", "[zadanie]+[1001]", "[zadanie]+[1000]", "[]", "[zadanie", "[a]]+[5]",
            "[wielolinijkowe\nzadanie]+[3.456]+[uwagi\ndwa]", "[z]+[0.125]", "[z]+[2.675]", "[z]+[nan]", "[z]+[inf]", "[z]+[1e2]", "[ z ] + [ 7 ] + [ u ]", "x" * 5000, "[" + "y" * 5000 + "]+[1]+[" + "n" * 3000 + "]"]:
    add("parse", [arg], id="parse-" + arg[:20])
add("parse", ["zadanie", 7.5])
add("default_budget", files=BASE_FILES, dirs=DIRS)
for text, name in {"ok": '{"team": {"usd": 25}}', "str": '{"team": {"usd": "40"}}', "big": '{"team": {"usd": 5000}}', "zero": '{"team": {"usd": 0}}', "list": '{"team": {"usd": [1]}}', "noteam": "{}", "bad": "x", "listroot": "[1]", "bool": '{"team": {"usd": true}}', "nan": '{"team": {"usd": NaN}}'}.items():
    add("default_budget", files={"wm/limits.json": text}, dirs=["wm"], id="budget-" + name)
add("default_budget", dirs=["wm"], id="budget-missing")
add("roles_config", files=BASE_FILES, dirs=DIRS)
for text, name in {"empty": "{}", "bad": "zły", "roles-list": '{"roles": [1]}', "role-null": '{"roles": {"researcher": null, "executor": {"max_turns": 5}}}', "role-list": '{"roles": {"researcher": [1]}}', "team-list": '{"roles": {}, "team": [1]}',
                   "team-override": '{"roles": {}, "team": {"budget_usd": 999, "work_dir": "w"}}'}.items():
    add("roles_config", files={"wm/roles.json": text, "wm/limits.json": json.dumps({"team": {"usd": 12}})}, dirs=["wm"], id="roles-" + name)
add("roles_config", dirs=["wm"], id="roles-missing")

# Ta sekcja dotyczy tematu „Ścieżki i pliki”.
add("session_dir", ["abcd1234ef"], env=ENV, dirs=DIRS)
add("session_dir", ["zzzz9999"], env=ENV, dirs=DIRS)
add("session_dir", ["abcd1234ef"], env=ENV | {"DANACO_SESSION": "{SB}/nope"}, dirs=DIRS)
add("session_dir", ["abcd1234ef"], env=ENV | {"DANACO_SESSION": " {SB}/sessions/acc/2026-11-18-abcd1234 "}, dirs=DIRS)
add("session_dir", ["abcd1234ef"], env={"DANACO_SESSIONS_ROOT": "{SB}/sessions"}, dirs=["sessions/acc/2026-11-18-abcd1234", "sessions/zzz/2026-11-17-abcd1234"])
add("team_file", ["abcd1234ef"], env=ENV, dirs=DIRS)
add("team_file", ["zzzz9999/x"], env=ENV, dirs=DIRS)
add("work_dir", ["abcd1234ef", None], env=ENV, dirs=DIRS, files=BASE_FILES)
add("work_dir", ["zzzz9999", None], env=ENV, dirs=DIRS, files=BASE_FILES)
doc0 = {"version": 1, "id": "ab12cd34", "session": "abcd1234ef", "account": "danaco-official", "state": "active", "task": "Zadanie łączone", "notes": "uwagi", "budget_usd": 25.0, "since": "2026-11-18T09:00:00Z", "stopped_at": None,
        "cwd": "/w", "work_dir": "/w/work/team", "orders": [], "cost_usd": 0.0, "debugger": {"started": {}, "reported": {}}, "updated_at": "2026-11-18T09:00:00Z"}
TEAM_PATH = "sessions/acc/2026-11-18-abcd1234/zespol.json"
add("load", ["abcd1234ef"], env=ENV, dirs=DIRS, files={TEAM_PATH: json.dumps(doc0)})
add("load", ["abcd1234ef"], env=ENV, dirs=DIRS, files={TEAM_PATH: json.dumps(dict(doc0, version=2))})
add("load", ["abcd1234ef"], env=ENV, dirs=DIRS, files={TEAM_PATH: "zły"})
add("load", ["abcd1234ef"], env=ENV, dirs=DIRS, files={TEAM_PATH: "[1]"})
add("load", ["abcd1234ef"], env=ENV, dirs=DIRS)
add("save", ["abcd1234ef", doc0], env=ENV, dirs=DIRS, read=[TEAM_PATH])
add("save", ["zzzz9999", doc0], env=ENV, dirs=DIRS, read=["state/zespol/zzzz9999.json"], id="save-state-dir")
add("instruction", [doc0, {"roles": {"researcher": {"type": "rozpoznanie", "model": "sonnet-5-5", "effort": "low", "max_turns": 40, "budget_usd": 4}, "executor": {"type": "w", "model": "m", "effort": "e", "max_turns": 1, "budget_usd": 2, "worktree": True}},
                      "team": {"default_roles": ["researcher", "executor", "nope"]}}])
add("instruction", [dict(doc0, notes=""), {"roles": {}, "team": {"default_roles": []}}])

# Ta sekcja dotyczy tematu „Start i stop”.
for arg in ["[Zrób projekt]+[15]+[ważne]", "Samo zlecenie", "", "[x]+[abc]"]:
    for active in (False, True):
        add("start", [{"team": {"active": active}} if active else {}, "abcd1234ef", arg, "/w"], env=ENV, dirs=DIRS, files=BASE_FILES | ({TEAM_PATH: json.dumps(doc0)} if active else {}),
            read=[TEAM_PATH, "orders/danaco-official-abcd1234.json"], id="start-%s-%s" % (arg[:8], active))
add("start", [{"team": {"active": True}}, "abcd1234ef", "Zadanie łączone", "/w"], env=ENV, dirs=DIRS, files=BASE_FILES | {TEAM_PATH: json.dumps(doc0)}, read=[TEAM_PATH], id="start-same-task")
add("start", [{}, "zzzz9999", "Bez katalogu sesji", "/w"], env=ENV | {"DANACO_SESSION": ""}, dirs=DIRS, files=BASE_FILES, read=["state/zespol/zzzz9999.json"], id="start-no-session-dir")
add("start", [{}, "abcd1234ef", "Zadanie", "/w"], env=ENV | {"DANACO_WORK_ORDERS_DIR": "off"}, dirs=DIRS, files=BASE_FILES, read=[TEAM_PATH], id="start-no-export")
add("stop", [{}, "abcd1234ef"], env=ENV, dirs=DIRS, files=BASE_FILES, id="stop-none")
add("stop", [{"team": {"active": True}}, "abcd1234ef"], env=ENV, dirs=DIRS, files=BASE_FILES | {TEAM_PATH: json.dumps(doc0), "agents.json": spec(agents=[agent(1, state="pracuje"), agent(2, state="gotowy"), agent(3, "controller", "uruchamianie")], stop_fail=[3])},
    read=[TEAM_PATH, "orders/danaco-official-abcd1234.json", "agents.calls"], id="stop-agents")
add("stop", [{"team": {"active": True}}, "abcd1234ef"], env=ENV, dirs=DIRS, files=BASE_FILES | {TEAM_PATH: json.dumps(doc0)}, read=[TEAM_PATH], id="stop-no-agents-module")

# Ta sekcja dotyczy tematu „Odświeżanie, eksport, debuger”.
agents = [agent(1, state="gotowy", koniec=T0 - 100), agent(2, "researcher", "pracuje", worktree=None, _koszt=0.5), agent(3, "controller", "blad", rola_nazwa="", worktree=None, write_scope=[])]
gitspec = {"diff --name-only abcdef1234567890..HEAD@/wt/1": "a.py\nb.py\n", "ls-files --others --exclude-standard@/wt/1": "b.py\nc.py\n"}
for force in (False, True):
    add("refresh", ["abcd1234ef", force, "profil-x"], env=ENV, dirs=DIRS, files=BASE_FILES | {TEAM_PATH: json.dumps(doc0), "agents.json": spec(agents=agents, git=gitspec)},
        read=[TEAM_PATH, "orders/danaco-official-abcd1234.json", "agents.calls"], id="refresh-force-%s" % force)
add("refresh", ["abcd1234ef", False, ""], env=ENV, dirs=DIRS, files=BASE_FILES | {TEAM_PATH: json.dumps(dict(doc0, refreshed_ts=T0 - 3.0)), "agents.json": spec(agents=agents, git=gitspec)}, read=[TEAM_PATH], id="refresh-too-soon")
add("refresh", ["abcd1234ef", True, ""], env=ENV, dirs=DIRS, files=BASE_FILES | {TEAM_PATH: json.dumps(doc0)}, read=[TEAM_PATH], id="refresh-no-module")
add("refresh", ["zzzz9999", True, ""], env=ENV, dirs=DIRS, files=BASE_FILES, id="refresh-no-team")
add("refresh", ["abcd1234ef", True, ""], env=ENV, dirs=DIRS, files=BASE_FILES | {TEAM_PATH: json.dumps(doc0), "agents.json": spec(session_agents_error="awaria")}, read=[TEAM_PATH], id="refresh-agents-error")
add("refresh", ["abcd1234ef", True, ""], env=ENV | {"DANACO_WORK_ORDERS_DIR": "{SB}/orders"}, dirs=DIRS, files=BASE_FILES | {TEAM_PATH: json.dumps(dict(doc0, state="stopped")), "agents.json": spec(agents=agents)},
    read=[TEAM_PATH, "orders/danaco-official-abcd1234.json"], id="refresh-stopped")
add("order_of", [agent(1)], env=ENV, files={"agents.json": spec()})
add("order_of", [agent(1, worktree=None, opis=None, effort=None, max_turns=None, tur=None, write_scope=None, budget_usd=None, stan="inny")], env=ENV, files={"agents.json": spec()}, id="order-minimal")
for i, dbg in enumerate([{"nr": 9, "rola": "debugger", "stan": "gotowy", "worktree": {"path": "/wt/9", "branch": "debugowanie/9", "base": "abcdef"}}, {"nr": 9, "rola": "debugger", "stan": "pracuje", "worktree": {"path": "/wt/9", "branch": "d", "base": "b"}},
                         {"nr": 9, "rola": "debugger", "stan": "blad", "worktree": None}]):
    started = {"1:3": {"debugger": 9, "executor": 1, "files": 2}}
    dbg_doc = dict(doc0, debugger={"started": started, "reported": {}})
    git2 = dict(gitspec, **{"log --format=%h %s abcdef..HEAD@/wt/9": "abc123 poprawka 1\ndef456 poprawka 2\n"})
    add("debugger_after_stage", ["abcd1234ef", dbg_doc, [agent(1)] + [dbg], None], env=ENV, files=BASE_FILES | {"agents.json": spec(git=git2)}, read=["agents.calls"], id="dbg-report-%d" % i)
add("debugger_after_stage", ["abcd1234ef", dict(doc0), [agent(1), agent(4, state="zakonczony", koniec=T0 - 5)], None], env=ENV, files=BASE_FILES | {"agents.json": spec(git=gitspec)}, read=["agents.calls"], id="dbg-start")
add("debugger_after_stage", ["abcd1234ef", dict(doc0), [agent(1)], None], env=ENV, files=BASE_FILES | {"agents.json": spec(git=gitspec, launch_error="budżet zespołu wyczerpany")}, read=["agents.calls"], id="dbg-launch-error")
add("debugger_after_stage", ["abcd1234ef", dict(doc0), [agent(1)], None], env=ENV, files=BASE_FILES | {"agents.json": spec(git={})}, read=["agents.calls"], id="dbg-no-changes")
add("debugger_after_stage", ["abcd1234ef", {"debugger": {"started": {"1:3": {"debugger": None, "reason": "x"}}}}, [agent(1)], None], env=ENV, files=BASE_FILES | {"agents.json": spec(git=gitspec)}, id="dbg-already")
add("debugger_after_stage", ["abcd1234ef", dict(doc0), [agent(1)], None], env=ENV, files={"wm/roles.json": json.dumps({"team": {"debugger_after_stage": False}}), "wm/limits.json": "{}", "agents.json": spec(git=gitspec)}, id="dbg-disabled")
add("debugger_after_stage", ["abcd1234ef", dict(doc0, debugger={"started": {"1:3": {"debugger": 9, "executor": 1}}, "reported": {}}), [agent(1), {"nr": 9, "rola": "debugger", "stan": "gotowy", "worktree": {"path": "/wt/9", "branch": "d", "base": "b"}}], None],
    env=ENV, files=BASE_FILES | {"agents.json": spec(git={"log --format=%h %s b..HEAD@/wt/9": "c1 a\n"}, message_fail=["1"])}, read=["agents.calls"], id="dbg-message-fail")
order_doc = dict(doc0, orders=[{"id": 1, "role": "executor", "role_label": "wykonawca", "state": "working", "title": "t", "cost_usd": 1.5, "budget_usd": 8.0, "model": "sonnet", "effort": "medium", "max_turns": 50, "write_scope": ["src"], "worktree_branch": "w", "started_at": None,
                                         "ended_at": None, "turns": 3, "stop_reason": None}, {"id": 2, "role": "researcher", "role_label": "", "state": "done", "title": "t", "cost_usd": 0.5, "budget_usd": 4.0, "model": "opus", "effort": "", "max_turns": 1, "write_scope": [], "worktree_branch": None,
                                                                                                                                                                        "started_at": None, "ended_at": None, "turns": 0, "stop_reason": None}], cost_usd=2.0)
add("export_doc", [order_doc, ""], env={"DANACO_PROFILE": "profil-env"})
add("export_doc", [order_doc, "profil-arg"])
add("export_doc", [dict(doc0, state="stopped"), ""])
add("export", ["abcd1234ef", dict(order_doc), ""], env=ENV, dirs=DIRS, files=BASE_FILES, read=["orders/danaco-official-abcd1234.json", TEAM_PATH])
add("export", ["abcd1234ef", dict(order_doc), ""], env=ENV | {"DANACO_WORK_ORDERS_DIR": "{SB}/nodir"}, dirs=DIRS, files=BASE_FILES, id="export-no-dir")
add("export", ["abcd1234ef", dict(order_doc), ""], env=ENV | {"DANACO_WORK_ORDERS_DIR": ""}, dirs=DIRS, files=BASE_FILES, id="export-empty-dir")
add("validate", [{"version": 1, "session": {"id": "a", "account": "b", "status": "idle"}, "team": {}, "orders": [{"id": 1, "state": "done"}]}], env=ENV, dirs=DIRS, files=BASE_FILES)
add("validate", [{"version": "x", "session": {"id": 1, "status": "bad"}, "orders": [{"id": "x", "state": "weird"}, 5]}], env=ENV, dirs=DIRS, files=BASE_FILES, id="validate-errors")
add("validate", [{}], env=ENV, dirs=["wm"], id="validate-no-schema")
add("costs", [order_doc])
add("costs", [dict(doc0)])
add("costs", [{"orders": [{"role": "r", "cost_usd": 0.005, "budget_usd": 0.125}], "cost_usd": 2.675}])

# Ta sekcja dotyczy tematu „Widoki”.
vfiles = BASE_FILES | {TEAM_PATH: json.dumps(order_doc), "agents.json": spec(agents=agents, git=gitspec, short={"claude-sonnet-5-5": "sonnet"})}
add("view", ["abcd1234ef", "zespol-lista", ""], env=ENV | {"DANACO_WORK_ORDERS_DIR": "off"}, dirs=DIRS, files=vfiles, id="view-list")
add("view", ["abcd1234ef", "zespol-lista", ""], env=ENV | {"DANACO_WORK_ORDERS_DIR": "off"}, dirs=DIRS, files=BASE_FILES, id="view-list-none")
for arg in ["", "1", "#1", "researcher", "badacz", "wykonawca", "nieznany", "99"]:
    add("view", ["abcd1234ef", "zespol-podglad", arg], env=ENV, dirs=DIRS, files=vfiles, id="view-preview-" + arg)
add("view", ["abcd1234ef", "zespol-podglad", "1"], env=ENV, dirs=DIRS, files=BASE_FILES, id="view-preview-no-module")
for arg in ["", "1", "1 tekst do agenta", "badacz  kilka słów\ni linia", "99 x", "wykonawca x"]:
    add("view", ["abcd1234ef", "zespol-zapis", arg], env=ENV, dirs=DIRS, files=vfiles | {"agents.json": spec(agents=agents, message_result={"_wznowiony": True} if arg.startswith("1") else {})}, read=["agents.calls"], id="view-write-" + arg[:8])
add("view", ["abcd1234ef", "zespol-zapis", "1 x"], env=ENV, dirs=DIRS, files=vfiles | {"agents.json": spec(agents=agents, message_fail=["1"])}, id="view-write-fail")
add("view", ["abcd1234ef", "zespol-zapis", "1 x"], env=ENV, dirs=DIRS, files=BASE_FILES, id="view-write-no-module")
for raw in ["", "  ", '["a", "b", " "]', "a:b: :c", '{"x": 1}', "[zły", '[1, null, "x"]']:
    add("scope", [], env={"DANACO_WRITE_SCOPE": raw}, id="scope-" + raw)

with open("cases-team.json", "w", encoding="utf-8") as f:
    json.dump(cases, f, ensure_ascii=False)
print(len(cases))
