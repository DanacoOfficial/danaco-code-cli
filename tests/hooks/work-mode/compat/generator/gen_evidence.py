# Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
# (c) 2026 Danaco Official. All rights reserved.
# Danaco Code
# Version: 1.1.0
#
# Generator przypadków modułu evidence: zapisuje cases-evidence.json dla nagrywania pierwowzoru.

import json

cases = []


def add(fn, args=None, **kw):
    cases.append(dict(fn=fn, args=args if args is not None else [], **kw))


PLAN_STD = """# Plan

## 1. Zrób A
Kryterium: A działa
Dowód: polecenie
Polecenie: `echo ok`
Oczekiwane: ok

### Punkt 2: Strona
Kryterium: Strona widoczna
Dowód: przeglądarka
Adres: <https://example.test/>
Widoczne: #tytul
Wyjaśnienie: kontekst
 dalszy wiersz

3. Scenariusz
Kryterium: Zakup
Dowód: scenariusz
Kroki:
- otwórz https://example.test/
- wpisz #pole = tekst
- wpisz w ramce iframe[name=x] :: input[name=card] = 4242
- kliknij Zapłać
- widoczne Dziękujemy
- czekaj 5
Wyjaśnienie: ok
"""
PLANS = {
    "std": PLAN_STD,
    "accept": "## 1. Tylko decyzja\nKryterium: Ktoś decyduje\nDowód: akceptacja\n",
    "dup": "## 1. A\nKryterium: a\nDowód: akceptacja\n## 1. B\nKryterium: b\nDowód: akceptacja\n",
    "missing_cmd": "## 1. A\nKryterium: a\nDowód: polecenie\n",
    "missing_browser": "## 1. A\nKryterium: a\nDowód: przeglądarka\nAdres: https://x/\n",
    "missing_steps": "## 1. A\nKryterium: a\nDowód: scenariusz\n",
    "empty": "",
    "no_points": "Zwykły tekst bez punktów\nJeszcze jeden",
    "bold": "## 1. **Gruby tytuł** ##\n**Kryterium:** gruby\n- **Dowód:** Przegladarka\n**Adres:** https://x/\n**Widoczne:** .klasa\n",
    "unicode": "## ٣. Cyfry arabskie\nKryterium: k\nDowód: akceptacja\n## 12) Dwanaście\nKryterium: k2\nDowód: `akceptacja`\n",
    "order": "## 5. Piąty\nKryterium: k\nDowód: akceptacja\n## 2. Drugi\nKryterium: k\nDowód: akceptacja\n",
    "bad_type": "## 1. A\nKryterium: a\nDowód: wróżba\n",
    "nokr": "## 1. A\nDowód: akceptacja\n",
    "crlf": "## 1. A\r\nKryterium: a\r\nDowód: akceptacja\r\n",
    "lsep": "## 1. A Kryterium: a Dowód: akceptacja ",
    "indented": "   ## 7 Siedem\n  Kryterium: z wcięciem\n  Dowód: akceptacja\n   Kryterium dodatek\n",
    "punkt": "Punkt 9: Dziewiąty\nKryterium: k\nDowód: akceptacja\n",
    "cmd_multiline": "## 1. A\nKryterium: a\nDowód: polecenie\nPolecenie: `bash -c 'x'`\n  druga linia\nOczekiwane: `ok`\n",
    "numbered_no_crit": "1. Nie punkt\nCoś innego\n2. Punkt\nKryterium: tak\nDowód: akceptacja\n",
    "steps_numbered": "## 1. A\nKryterium: a\nDowód: scenariusz\nKroki:\n1. otwórz http://a/\n2) kliknij Dalej\n* widoczne OK\n",
}
for name, text in PLANS.items():
    add("parse_plan", [text], id="plan-" + name)

# Ta sekcja dotyczy tematu „Argument i modele”.
for arg in ["[A]", "[A]+[B]", "[A]+[B]+[C]", "[A]+[]+[C]", "[]", "  [ zadanie ] + [opus-4-8] ", "[A]+[B]+[C]+[D]", "A", "", "[a\nb]+[c]",
            "[A]\n", "[A] [B]", "[A]+[B]x", "[a]+[sonnet-5-5]+[uwagi\ndwa wiersze]"]:
    add("with_evidence", [arg], id="withev")
    add("parse_argument", [arg], id="arg")
for name in ["", "opus-5-5", "OPUS-4-8", "claude-opus-5-5", "nieznany", "  sonnet-5-5  ", None]:
    add("model_verifier", [name if name is not None else ""])
add("model_verifier", ["x", {"model_domyslny": "m1", "modele": {"m1": "id1"}}])
add("model_verifier", ["", {"model_domyslny": "m1", "modele": {"m1": "id1"}}])
add("model_verifier", ["id1", {"model_domyslny": "m1", "modele": {"m1": "id1"}}])

# Ta sekcja dotyczy tematu „Konfiguracja”.
add("configuration")
conf_cases = {
    "ok": '{"limit_odbic": 5, "czas_dowodu_s": 2.0, "modele": {"x": "y"}, "nowy": 1}',
    "bad": "{nie json",
    "list": '[["a", 1], ["limit_odbic", 9]]',
    "listbad": '[["a"]]',
    "str": '"ab"',
    "strempty": '""',
    "num": "5",
    "null": "null",
    "emptydict": "{}",
    "bom": "﻿{}",
}
for name, text in conf_cases.items():
    add("configuration", env={"DANACO_EVIDENCE_CONFIG": "{SB}/conf.json"}, files={"conf.json": text}, id="conf-" + name)
add("configuration", env={"DANACO_EVIDENCE_CONFIG": "{SB}/missing.json"}, id="conf-missing")
add("configuration", env={"DANACO_EVIDENCE_CONFIG": "{SB}/dir"}, dirs=["dir"], id="conf-dir")
add("configuration", env={"DANACO_EVIDENCE_CONFIG": "{SB}/bin.json"}, files={"bin.json": {"bytes_hex": "ff7b7d"}}, id="conf-binary")

# Ta sekcja dotyczy tematu „Sesje i ścieżki”.
sess_env = {"DANACO_SESSIONS_ROOT": "{SB}/sess"}
sess_dirs = ["sess/2026-11-18-abcd1234", "sess/2026-11-18-abcd1234/work", "sess/acc/2026-11-17-abcd1234", "sess/xx-abcd1234", "sess/2026-11-18-ffff0000/subagents/2026-11-18-abcd1234",
             "sess/.hidden/2026-11-18-abcd1234"]
add("directories", ["abcd1234"], env=sess_env, dirs=sess_dirs)
add("directories", ["zzzz9999"], env=sess_env, dirs=sess_dirs)
add("plan_path", ["abcd1234xxx"], env=sess_env, dirs=sess_dirs)
add("plan_path", ["abcd1234xxx", True], env=sess_env, dirs=sess_dirs)
add("plan_path", ["nope0000"], env=sess_env, dirs=sess_dirs)
add("plan_path", ["nope0000", True], env=sess_env, dirs=[])
add("plan_path", ["ąę123456"], env=sess_env, dirs=[])
add("directories", ["abcd1234"], env={"DANACO_SESSIONS_ROOT": "{SB}/sess", "DANACO_SESSIONS_USERS": "{SB}/users", "DANACO_SESSIONS_CACHE": "{SB}/cache"},
    dirs=["users/a/sessions/2026-01-01-abcd1234", "users/b/c/sessions/2026-01-02-abcd1234", "cache/acc/sessions/2026-01-03-abcd1234",
          "cache/acc/sessions/x/2026-01-04-abcd1234"])
add("load_plan_file", ["{SB}/plan.md"], files={"plan.md": PLAN_STD})
add("load_plan_file", ["{SB}/nope.md"])
add("load_plan_file", ["{SB}/bin.md"], files={"bin.md": {"bytes_hex": "23232031ff"}})

# Ta sekcja dotyczy tematu „Inicjowanie”.
for arg in ["[Napisz skrypt]", "[{SB}/plan.md]", "[{SB}/plan.md]+[opus-4-8]+[uwaga dla weryfikatora]", "[{SB}/brak.md]", "[~/p.md]", "[]", "źle", "[x]+[nieznany]",
            "[rel/plan.md]", "[plan.md]"]:
    for auto in (False, True):
        for agent in (False, True):
            add("initialize", [{}, arg, "abcd1234ef", "{SB}/cwd", agent, auto], env=sess_env, dirs=sess_dirs + ["cwd/rel", "home"],
                files={"plan.md": PLAN_STD, "cwd/plan.md": PLAN_STD, "cwd/rel/plan.md": PLAN_STD, "home/p.md": PLAN_STD}, id=f"init-{auto}-{agent}")
add("initialize", [{}, "[{SB}/e.md]", "abcd1234ef", ""], env=sess_env, files={"e.md": ""}, id="init-empty-plan")
add("initialize", [{}, "[{SB}/e.md]", "abcd1234ef", ""], env=sess_env, files={"e.md": "## 1. A\nKryterium: a\nDowód: polecenie\n"}, id="init-bad-plan")
add("initialize", [{"x": 1}, "[Zadanie]", "abcd1234ef", ""], env=sess_env, id="init-existing")

# Ta sekcja dotyczy tematu „Stan dowodu”.
def evidence(stage="wykonanie", points=None, **extra):
    base = {"aktywny": True, "agent": False, "a": "zadanie", "model": "claude-opus-5-5", "uwagi": "", "punkty": points if points is not None else [], "poza_zakresem": [],
            "przypomnienia": 0, "plan_plik": "{SB}/plan.md", "etap": stage}
    base.update(extra)
    return base


def point(nr, kind="polecenie", state="oczekuje", **extra):
    base = {"nr": nr, "tytul": f"Punkt {nr}", "kryterium": f"Kryterium {nr}", "dowod": kind, "polecenie": "echo ok", "oczekiwane": "ok", "adres": "", "widoczne": "",
            "kroki": [], "wyjasnienie": "", "stan": state, "powod": "", "zrzut": "", "wynik": "", "odbicia": 0, "historia": [], "uwaga_danaco_official": ""}
    base.update(extra)
    return base


def container(ev):
    return {"dowod": ev}


three = lambda: evidence(points=[point(1), point(2, "akceptacja", polecenie=""), point(3, "przeglądarka", adres="https://x/", widoczne="#a", polecenie="", oczekiwane="")])
for arg in ["plan", "1", "1,2", "1-3", "p2", "w1", "9", "", "1 2 3", "abc", "3-1", "1-500", "plan 1", "²", "٣", "1_0", "s1 w1", "PLAN"]:
    add("accept", [container(three()), arg], files={"plan.md": PLAN_STD}, id="accept-" + arg)
    add("accept", [container(evidence("plan", [])), arg], files={"plan.md": PLAN_STD}, id="accept-plan-stage-" + arg)
    add("reject", [container(three()), arg + " uwaga"], id="reject-" + arg)
    add("reject", [container(evidence("plan", [])), arg + " zmień to"], id="reject-plan-stage-" + arg)
    add("parse_scope", [arg])
add("accept", [{}, "1"])
add("accept", [{"dowod": {"aktywny": False}}, "1"])
add("accept", [container(evidence("plan", [])), "plan"], id="accept-plan-nofile")
add("accept", [container(evidence("plan", [], plan_plik="{SB}/e.md")), "plan"], files={"e.md": ""}, id="accept-plan-emptyfile")
add("accept", [container(evidence("plan", [], plan_plik="{SB}/b.md")), "plan"], files={"b.md": "## 1. A\nKryterium: a\nDowód: polecenie\n"}, id="accept-plan-badfile")
add("accept", [container(evidence("plan", [], plan_plik="{SB}/d")), "plan"], dirs=["d"], id="accept-plan-dir")
add("reject", [{}, "1 x"])
add("reject", [container(three()), ""])
add("reject", [container(three()), "1"])
add("reject", [container(three()), "plan"])
add("reject", [container(evidence("plan", [], auto=True)), "plan nie tak"])
add("reject", [container(three()), "  2   wiele   spacji  "])
add("reject", [container(three()), "1,2 uwaga\ndruga linia"])
add("retry", [evidence(points=[point(1, state="przekazany", escalation="verifier"), point(2, state="przekazany"), point(3)], verification_failures=2)])
add("return_failures", [evidence(points=[point(1, state="przekazany", escalation="verifier"), point(2)], verification_failures=2), "inna uwaga"])
add("finish", [container(three())])
add("finish", [{}])
add("table", [three()])
add("table", [evidence(points=[])])
add("table", [evidence(points=[point(1, state="zaliczony", powod="ok", zrzut="/x.png"), point(2, "akceptacja")], poza_zakresem=["a", "b"])])
add("everything_finished", [evidence(points=[point(1, state="zaliczony"), point(2, state="zaakceptowany")])])
add("everything_finished", [evidence(points=[point(1, state="zaliczony"), point(2)])])
add("everything_finished", [evidence(points=[])])
add("active", [container(three())])
add("active", [{"dowod": {"aktywny": False}}])
add("active", [{"dowod": 3}])
add("find", [three(), 2])
add("find", [three(), 7])

# Ta sekcja dotyczy tematu „Ocena planu”.
add("prompt_plan", [evidence("plan", [], a="Zrób rzecz", uwagi="uwaga X", plan_uwagi=["u1", "u2", "u3", "u4"]), [point(1), point(2, "akceptacja", polecenie="", oczekiwane="")], {}])
add("prompt_plan", [evidence("plan", []), [], {}])
for answer in [{"werdykt": "zatwierdzony"}, {"werdykt": " ZWROCONY ", "uwagi": ["a", " ", "b" * 600, 5, None, {"x": 1}], "wymagane_akceptacje": [3, "4", -2, "5", 1.0, True, "x", "--7"]},
               {"werdykt": "inny"}, {"werdykt": ""}, {}, None, {"werdykt": "zatwierdzony", "uwagi": "abc", "wymagane_akceptacje": {"2": 1, "11": 2}},
               {"werdykt": "zatwierdzony", "uwagi": [str(i) for i in range(15)]}, {"werdykt": "zatwierdzony", "wymagane_akceptacje": ["²"]}]:
    add("process_eval", [answer])
add("prelim", [[point(1, "akceptacja"), point(2, "akceptacja")]])
add("prelim", [[point(1, "akceptacja"), point(2)]])
add("prelim", [[]])

# Ta sekcja dotyczy tematu „Przeglądarka: kroki”.
add("steps_browser", [point(1, "przeglądarka", adres="https://x/", widoczne="#a")])
add("steps_browser", [point(1, "scenariusz", kroki=["Otwórz https://a/", "kliknij  Dalej ", "wpisz #p = tekst z = znakiem", "wpisz w ramce f[name=a] :: input = 42", "widoczne Gotowe", "czekaj 15 ms", "OTWÓRZ https://b/",
                                                       "otworz http://c/", "czekaj dużo", "dopisz coś", "wpisz bez równości"])])

# Ta sekcja dotyczy tematu „Wykonanie dowodów”.
run_dir = "{SB}/out"
run_env = {"DANACO_EVIDENCE_CONFIG": "{SB}/conf.json"}
conf_fast = '{"czas_dowodu_s": 2, "node": "{SB}/node.sh", "node_path": "/np", "przegladarki": "/br", "przegladarka_skrypt": "{SB}/b.js"}'
base_files = {"conf.json": conf_fast, "b.js": "", "node.sh": '#!/bin/sh\ncat "$2" >/dev/null\nprintf \'%s\\n\' \'{"ok": true}\'\n'}
for cmd, expected in [("echo ok", "ok"), ("echo ok", "brak"), ("exit 3", ""), ("echo err >&2; echo out", ""), ("echo err >&2; exit 0", ""), ("sleep 5", ""), ("rm -rf x", ""),
                      ("printf 'a\\r\\nb\\rc'", ""), ("yes x | head -c 6000", ""), ("echo zażółć", "zażółć"), ("kill -9 $$", ""), ("echo ok", "")]:
    add("run_evidence", [point(1, polecenie=cmd, oczekiwane=expected), run_dir, "{SB}/cwd"], env=run_env, files=base_files, dirs=["cwd", "out"], guard=True, id="run-" + cmd)
add("run_evidence", [point(1, polecenie="pwd"), run_dir, "{SB}/missing-cwd"], env=run_env, files=base_files, dirs=["out"], id="run-missing-cwd")
add("run_evidence", [point(1, polecenie="echo hi"), run_dir, ""], env=run_env, files=base_files, dirs=["out"], id="run-empty-cwd")
add("run_evidence", [point(1, polecenie="printf '\\377'"), run_dir, "{SB}/cwd"], env=run_env, files=base_files, dirs=["cwd", "out"], id="run-invalid-utf8")
add("run_evidence", [point(2, "akceptacja"), run_dir, ""], env=run_env, files=base_files, dirs=["out"])
for body, name in [('printf \'%s\\n\' \'{"ok": true}\'', "ok"), ('printf \'%s\\n\' \'{"ok": false, "powod": "nie ma"}\'', "fail-powod"), ('printf \'%s\\n\' \'{"ok": false}\'', "fail"),
                   ("echo nie-json", "nonjson"), ("true", "empty"), ("printf '%s\\n' '[1,2]'", "list"), ('printf \'%s\\n\\n\\n\' \'{"ok": 1, "powod": ["x"]}\'', "ok1"),
                   ('printf \'log\\n%s\\n\' \'{"ok": false, "powod": {"a": 1}}\'', "powod-dict"), ("sleep 5", "timeout"), ("exit 1", "exit1")]:
    files = dict(base_files)
    files["node.sh"] = "#!/bin/sh\n" + body + "\n"
    add("run_evidence", [point(1, "przeglądarka", adres="https://x/", widoczne="#a", polecenie=""), run_dir, ""], env=run_env, files=files, executable=["node.sh"], dirs=["out"], id="browser-" + name)
add("run_evidence", [point(1, "scenariusz", kroki=["otwórz http://x/", "zły krok"]), run_dir, ""], env=run_env, files=base_files, executable=["node.sh"], dirs=["out"], id="browser-unknown")
add("run_evidence", [point(1, "scenariusz", kroki=["otwórz http://x/"]), run_dir, ""], env=run_env, files=base_files, dirs=["out"], id="browser-noexec")
bad_node = '{"czas_dowodu_s": 2, "node": "{SB}/nonexistent", "przegladarka_skrypt": "{SB}/b.js"}'
add("run_evidence", [point(1, "scenariusz", kroki=["otwórz http://x/"]), run_dir, ""], env=run_env, files={"conf.json": bad_node, "b.js": ""}, dirs=["out"], id="browser-missing-node")
add("run_evidence", [point(1, "scenariusz", kroki=["otwórz http://x/"]), "{SB}/nodir", ""], env=run_env, files=base_files, id="browser-no-outdir")
add("run_evidence", [point(1, "scenariusz", kroki=["otwórz http://x/"]), run_dir, ""], env={"DANACO_EVIDENCE_CONFIG": "{SB}/conf.json"},
    files={"conf.json": '{"node": "{SB}/node.sh", "przegladarka_skrypt": "rel.js"}', "node.sh": "#!/bin/sh\necho '{\"ok\": true}'\n"}, executable=["node.sh"], dirs=["out"], id="browser-rel-script")

# Ta sekcja dotyczy tematu „Prompt weryfikatora i wywołanie”.
res = {"1": {"ok": True, "tekst": "wynik", "zrzut": ""}, "2": {"ok": False, "tekst": ["lista"], "zrzut": "/s.png"}}
pts = [point(1, wyjasnienie="kontekst", uwaga_danaco_official="uwaga"), point(2), point(3)]
add("prompt_verifier", [evidence(uwagi="uwagi dla weryfikatora"), pts, res, {"rejestr_decyzji": "{SB}/rej.md"}], files={"rej.md": "x"})
add("prompt_verifier", [evidence(), pts, {}, {"rejestr_decyzji": "{SB}/nie.md"}])
add("prompt_verifier", [evidence(), [], {}, {}])
for text, name in [('{"punkty": [], "uwagi_poza_zakresem": []}', "obj"), ('{"result": "{\\"punkty\\": [1]}"}', "env"), ('{"result": "bez json"}', "envbad"), ('{"result": 5, "punkty": [2]}', "both"),
                   ("blah {\"a\": 1} blah", "embedded"), ("blah", "none"), ("}{", "reverse"), ("[1,2]", "list"), ("", "empty"), ('{"a": 1} i {"b": 2}', "two"), ('{"result": "x {\\"p\\": 1} y"}', "nested"),
                   ("```json\n{\"a\": NaN}\n```", "nan"), ("{\"a\": 1,}", "trailing")]:
    add("extract_json", [text], id="json-" + name)
vconf = '{"czas_weryfikatora_s": 2, "miejsca": {"danaco-official": "danaco-official/prof"}, "modele": {"m": "mm"}}'
add("call_verifier", ["prompt", "mm", None], env={"DANACO_EVIDENCE_CONFIG": "{SB}/conf.json", "STUB_GATEWAY": "{SB}/stub.json"},
    files={"conf.json": vconf, "stub.json": json.dumps({"returncode": 0, "stdout": '{"punkty": []}', "stderr": ""})}, id="verifier-gateway")
add("call_verifier", ["prompt ż", "mm", None], env={"DANACO_EVIDENCE_CONFIG": "{SB}/conf.json", "STUB_GATEWAY": "{SB}/stub.json"},
    files={"conf.json": vconf, "stub.json": json.dumps({"returncode": 2, "stdout": "o", "stderr": "błąd " * 100})}, id="verifier-gateway-exit")
add("call_verifier", ["prompt", "mm", None], env={"DANACO_EVIDENCE_CONFIG": "{SB}/conf.json", "STUB_GATEWAY": "{SB}/stub.json"},
    files={"conf.json": vconf, "stub.json": json.dumps({"returncode": 3, "stdout": " tylko stdout ", "stderr": ""})}, id="verifier-gateway-exit-stdout")
add("call_verifier", ["prompt", "mm", None], env={"DANACO_EVIDENCE_CONFIG": "{SB}/conf.json", "STUB_GATEWAY": "{SB}/stub.json"},
    files={"conf.json": vconf, "stub.json": json.dumps({"raise": "odmowa bramy"})}, id="verifier-gateway-raise")
add("call_verifier", ["prompt", "mm", {"miejsca": {}, "czas_weryfikatora_s": 2}], env={"STUB_GATEWAY": "{SB}/stub.json"}, files={"stub.json": "{}"}, id="verifier-noprofile")
verifier_env = {"DANACO_EVIDENCE_CONFIG": "{SB}/conf.json", "DANACO_EVIDENCE_VERIFIER": "{SB}/ver.sh"}
for body, name in [('cat >/dev/null; echo "model=$1"; printf \'%s\' \'{"punkty": [{"nr": 1, "werdykt": "zaliczony"}]}\'', "ok"), ("cat >/dev/null; echo oops >&2; exit 4", "exit"),
                   ("cat >/dev/null; sleep 5", "timeout"), ("cat >/dev/null; echo nothing", "nojson"), ("cat > in.txt; cat in.txt", "echo")]:
    add("call_verifier", ["pytanie ż", "mm", None], env=verifier_env, files={"conf.json": '{"czas_weryfikatora_s": 1}', "ver.sh": "#!/bin/sh\n" + body + "\n"}, executable=["ver.sh"], id="verifier-override-" + name)
add("call_verifier", ["p", "mm", None], env=verifier_env, files={"conf.json": '{"czas_weryfikatora_s": 1}'}, id="verifier-override-missing")
add("evaluate_plan", [evidence("plan", [], a="zadanie"), [point(1)], None], env=verifier_env, files={"conf.json": '{"czas_weryfikatora_s": 1, "czas_oceny_planu_s": 3}',
    "ver.sh": "#!/bin/sh\ncat >/dev/null; sleep 2; echo '{\"werdykt\": \"zatwierdzony\"}'\n"}, executable=["ver.sh"], id="evaluate-plan-timeout-override")

# Ta sekcja dotyczy tematu „Werdykty”.
conf3 = {"limit_odbic": 2}
ans = {"punkty": [{"nr": 1, "werdykt": "zaliczony", "powod": "dobrze"}, {"nr": "2", "werdykt": "niezaliczony", "powod": "źle"}, {"nr": 3}, "x", {"nr": "x"}, {"nr": 4, "werdykt": "zaliczony"}],
       "uwagi_poza_zakresem": ["jedna", "", None, "druga"]}
add("apply_verdicts", [evidence(), [point(1), point(2), point(3), point(5)], ans, conf3])
add("apply_verdicts", [evidence(poza_zakresem=["stare"]), [point(2, odbicia=1, historia=["h"], zrzut="/s.png")], {"punkty": [{"nr": 2, "werdykt": "nie", "powod": "x" * 500}]}, conf3])
add("apply_verdicts", [evidence(poza_zakresem=["stare"]), [point(2)], {}, conf3])
add("apply_verdicts", [evidence(), [point(2)], {"punkty": None}, conf3])
add("apply_verdicts", [evidence(), [point(2)], {"punkty": "12"}, conf3])
add("apply_verdicts", [evidence(), [point(2)], {"punkty": [{"nr": -2, "werdykt": "zaliczony"}, {"nr": 2.0, "werdykt": "zaliczony"}, {"nr": True}]}, conf3])
add("apply_verdicts", [evidence(), [point(1)], {"punkty": [{"nr": 1, "werdykt": "zaliczony", "powod": ["lista"]}]}, {"limit_odbic": 2.0}])
add("reason_rejections", [evidence(points=[point(1, state="niezaliczony", powod="p", odbicia=2, uwaga_danaco_official="uwaga"), point(2, state="zaliczony"), point(3, state="niezaliczony", powod="q", odbicia=1)])],
    env={"DANACO_EVIDENCE_CONFIG": "{SB}/conf.json"}, files={"conf.json": '{"limit_odbic": 4.0}'})
add("reason_rejections", [evidence(points=[])])
add("refresh", [evidence(points=[point(1, wyjasnienie="stare"), point(9, wyjasnienie="nie ruszać")], plan_plik="{SB}/plan.md")], files={"plan.md": PLAN_STD})
add("refresh", [evidence(points=[point(1, wyjasnienie="stare")], plan_plik="{SB}/nope.md")])
add("refresh", [evidence(points=[point(1, wyjasnienie="stare")], plan_plik="{SB}/bad.md")], files={"bad.md": "## 1. A\nKryterium: a\nDowód: polecenie\n"})
add("points_to_check", [evidence(points=[point(1), point(2, state="niezaliczony"), point(3, "akceptacja"), point(4, state="zaliczony"), point(5, state="przekazany")])])
add("waits", [evidence(points=[point(1), point(2, state="niezaliczony"), point(3, "akceptacja"), point(4, state="zaliczony"), point(5, state="przekazany")])])
cp_files = dict(base_files)
cp_files["conf.json"] = json.dumps({"czas_dowodu_s": 2, "czas_weryfikatora_s": 2, "miejsca": {"danaco-official": "danaco-official/prof"}, "node": "{SB}/node.sh", "przegladarka_skrypt": "{SB}/b.js"})
cp_files["stub.json"] = json.dumps({"returncode": 0, "stdout": '{"punkty": [{"nr": 1, "werdykt": "zaliczony"}]}', "stderr": ""})
add("check_points", ["{SB}/store", "sess1", evidence(uwagi="u"), [point(1), point(2, "przeglądarka", adres="https://x/", widoczne="#a", polecenie="", oczekiwane="")], "{SB}/cwd"],
    env={"DANACO_EVIDENCE_CONFIG": "{SB}/conf.json", "STUB_GATEWAY": "{SB}/stub.json"}, files=cp_files, dirs=["cwd", "store"], executable=["node.sh"], guard=True, id="check-points")
add("results_directory", ["{SB}/store", "sess1"], dirs=["store"])
add("results_directory", ["{SB}/nostore/deeper", "sess/1"])
add("results_directory", ["{SB}/file", "s"], files={"file": "x"}, id="results-dir-on-file")

with open("cases-evidence.json", "w", encoding="utf-8") as f:
    json.dump(cases, f, ensure_ascii=False)
print(len(cases))
