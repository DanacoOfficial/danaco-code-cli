# Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
# (c) 2026 Danaco Official. All rights reserved.
# Danaco Code
# Version: 1.1.0
#
# Generator przypadków modułu supervisor: zapisuje cases-supervisor.json dla nagrywania pierwowzoru.

import copy, hashlib, json

cases = []
T0 = 1763460000.25


def add(fn, args=None, **kw):
    cases.append(dict(fn=fn, args=args if args is not None else [], **kw))


def mailbox(**kw):
    base = {"wersja": 1, "transkrypt": "", "cwd": "", "offsety": {}, "cykl": 0, "ostatni_cykl": 0.0, "epoka": 0, "zdarzenia": [], "uwagi": [], "blokady": [], "pytania": [],
            "wpisy": [], "wskazowki": [], "ocena": "", "bledy": 0, "ostatnia_zmiana": 0.0, "od": 0.0, "pierwszy": True, "wyciszone": [], "przeglady": {}}
    base.update(kw)
    return base


def ev(t, narz="Bash", **kw):
    d = {"narz": narz, "t": float(t), "kto": "główny", "id": kw.pop("id", "i%d" % int(t))}
    d.update(kw)
    return d


def remark(i="r1", issue="test:abc", status="czeka", **kw):
    d = {"id": i, "czas": T0 - 1000.0, "sprawa": issue, "zauwazyl": "zauważyłem " + i, "tresc": "treść " + i, "nakaz": "nakaz " + i, "status": status, "dostarczona": None,
         "rodzaj": "test", "sygnatura": "abc", "slowa": None, "polecenie": "", "kroki": 0, "dowod": None}
    d.update(kw)
    return d


BASE_CONF = {"model_domyslny": "opus-5-5", "miejsca": {"danaco-official": "danaco-official/subagent-verifier-danaco-official"}, "czas_przegladu_s": 2, "oczekiwanie_na_odpowiedz_s": 38,
             "odpytywanie_s": 5, "ponowienie_po_bledzie_s": 90, "skrot_znakow": 60000, "zdarzenia_pamiec": 600, "uwag_na_cykl": 3, "odstep_uwag_s": 300, "czas_na_poprawe_s": 240,
             "kroki_na_poprawe": 3, "zignorowane_do_blokady": 2, "eskalacja_po": 3,
             "progi": {"powtorzony_test": 3, "powtorzony_agent": 2, "podobienstwo_agentow": 0.8, "powtorzony_blad": 3, "kroki_bez_zmian": 40, "minuty_bez_zmian": 20, "bezpieczenstwo_okno": 30,
                       "bezpieczenstwo_najmniej": 8, "bezpieczenstwo_udzial": 0.4}}
ENV_SESS = {"DANACO_SESSIONS_ROOT": "{SB}/sessions"}
STORE = {"katalog": "{SB}/store"}


def store(state=None):
    d = dict(STORE)
    if state is not None:
        d["state"] = state
    return d


# Ta sekcja dotyczy tematu „Konfiguracja i argument”.
add("configuration")
for name, text in {"ok": json.dumps({"czas_przegladu_s": 5, "progi": {"powtorzony_test": 7}, "x": 1, "weryfikacja_znacznikow": {"directory": "/x"}}), "bad": "{x", "list": "[1]", "str": '"s"', "progi_bad": '{"progi": 5}',
                   "empty": "{}"}.items():
    add("configuration", env={"DANACO_SUPERVISOR_CONFIG": "{SB}/sup.json"}, files={"sup.json": text}, id="conf-" + name)
add("configuration", env={"DANACO_SUPERVISOR_CONFIG": "{SB}/missing.json"}, id="conf-missing")
for paths in ([], ["{SB}/s1.json"], ["{SB}/s1.json", "{SB}/s2.json"], ["{SB}/nope.json"], ["{SB}/bad.json", "{SB}/s2.json"], ["{SB}/s3.json"], ["{SB}/s4.json"], ["{SB}/s5.json"]):
    add("hook_limit", [paths], files={
        "s1.json": json.dumps({"hooks": {"UserPromptSubmit": [{"hooks": [{"command": "danaco-work-hook prompt", "timeout": 12}, {"command": "other", "timeout": 3}, {"command": "danaco-work-hook prompt --x", "timeout": "20"}]}]}}),
        "s2.json": json.dumps({"hooks": {"UserPromptSubmit": [{"hooks": [{"command": "danaco-work-hook prompt", "timeout": 30.5}]}]}}),
        "bad.json": "x",
        "s3.json": json.dumps({"hooks": {"UserPromptSubmit": [{"hooks": [{"command": "danaco-work-hook prompt", "timeout": [1]}]}]}}),
        "s4.json": json.dumps({"hooks": []}),
        "s5.json": json.dumps({"hooks": {"UserPromptSubmit": [{"hooks": [{"command": "danaco-work-hook prompt"}]}]}}),
    })
add("hook_limit", [[]], env={"DANACO_PROFILE": "x/y"}, id="hook-limit-profile")
add("waiting", [BASE_CONF])
add("waiting", [dict(BASE_CONF, oczekiwanie_na_odpowiedz_s=3)])
add("waiting", [dict(BASE_CONF, oczekiwanie_na_odpowiedz_s=1000.5)])
add("process", [], env={"DANACO_SUPERVISOR_PROCESS": "1"})
add("process", [])
for arg in ["", "5", "5 min", "1,5m", "1.5 minuty", "opus-4-8", "claude-opus-4-8", "[5]", "[5]+[opus-4-8]", "[5]+[opus-4-8]+[wytyczne tu]", "[]+[]+[wyt]", "[opus-4-8]", "[0]", "[abc]", "[2000]", "[-1]", "[nan]", "[5]+[x]",
            "wytyczne bez nawiasów", "[5]+[opus-5-5]+[a]+[b]", "[ 7 ] + [ sonnet-5-5 ] + [  dużo   spacji  ]", "[1440]", "[1441]", "[inf]", "5 godzin", " 12 ", "[5]\n", "[a\nb]"]:
    add("parse_argument", [arg], id="parse-" + arg)
add("parse_argument", ["[5]", {"model_domyslny": "sonnet-5-5"}])
add("parse_argument", ["x" * 3000])
for settings in [{}, {"minuty": 5, "model_nazwa": "opus-5-5", "wytyczne": "  dbaj  "}, {"minuty": 2.5, "model": "m", "nacisk": "stare"}, {"minuty": 0.0, "model_nazwa": ""}, {"minuty": 1e-7, "model": "x"}]:
    add("settings_description", [settings])
    add("guidelines", [settings])
add("empty_mailbox")

# Ta sekcja dotyczy tematu „Skrzynka”.
mb = mailbox(transkrypt="/t.jsonl", uwagi=[remark()])
add("load", [store(), "s1"], files={"store/nadzor/s1.json": json.dumps(mb)}, dirs=["store"])
add("load", [store(), "s1"], files={"store/nadzor/s1.json": "zły"}, dirs=["store"])
add("load", [store(), "s1"], files={"store/nadzor/s1.json": "[1]"}, dirs=["store"])
add("load", [store(), "s1"], dirs=[])
add("enable", [store(), "s1", {"transcript_path": "/tr.jsonl", "cwd": "/w"}], files={"store/nadzor/s1.json": json.dumps(mb)}, read=["store/nadzor/s1.json"], dirs=["store"])
add("enable", [store(), "s1", {}], read=["store/nadzor/s1.json"])
add("ask", [store(), "s1", "  Jak idzie praca?  "], read=["store/nadzor/s1.json"])
add("ask", [store(), "s1", "  Jak idzie praca?  "], files={"store/nadzor/s1.json": json.dumps(mailbox(pytania=[{"id": "p1", "klucz": hashlib.sha1("Jak idzie praca?".encode()).hexdigest()[:8], "czas": T0 - 100, "tekst": "x", "odpowiedz": None, "pokazana": False}]))},
    read=["store/nadzor/s1.json"], id="ask-duplicate")
add("ask", [store(), "s1", "Jak idzie praca?"], files={"store/nadzor/s1.json": json.dumps(mailbox(pytania=[{"id": "p1", "klucz": hashlib.sha1("Jak idzie praca?".encode()).hexdigest()[:8], "czas": T0 - 1000, "tekst": "x", "odpowiedz": None, "pokazana": False}]))},
    read=["store/nadzor/s1.json"], id="ask-old-duplicate")
add("ask", [store(), "s1", "ż" * 5000], read=["store/nadzor/s1.json"])
answered = mailbox(pytania=[{"id": "p1", "klucz": "k", "czas": T0, "tekst": "pytanie", "odpowiedz": "odpowiedź", "pokazana": False}])
add("wait", [store(), "s1", "p1", 2], files={"store/nadzor/s1.json": json.dumps(answered)}, read=["store/nadzor/s1.json"])
add("wait", [store(), "s1", "p2", 1], files={"store/nadzor/s1.json": json.dumps(answered)})
add("wait", [store(), "s1", "p1", 1], files={"store/nadzor/s1.json": json.dumps(mailbox(pytania=[{"id": "p1", "klucz": "k", "czas": T0, "tekst": "pytanie", "odpowiedz": None, "pokazana": False}]))})
add("summary", [store(), "s1", {"minuty": 5, "model_nazwa": "opus-5-5"}], files={"store/nadzor/s1.json": json.dumps(mailbox(cykl=3, ocena="dobrze", uwagi=[remark("r1"), remark("r2", status="dostarczona")], pytania=[
    {"id": "p1", "klucz": "k", "czas": T0, "tekst": "pytanie", "odpowiedz": "odp", "pokazana": False}, {"id": "p2", "klucz": "k2", "czas": T0, "tekst": "t2", "odpowiedz": None, "pokazana": False}],
    blokady=[{"sprawa": "s", "epoka": 0, "powod": "powód blokady"}, {"sprawa": "s2", "epoka": 5, "powod": "stara"}]))}, read=["store/nadzor/s1.json"])
add("summary", [store(), "s1", {}], read=["store/nadzor/s1.json"], id="summary-empty")

# Ta sekcja dotyczy tematu „Raport”.
sess_dirs = ["sessions/2026-11-18-abcd1234"]
add("report_file", ["abcd1234xx", store()], env=ENV_SESS, dirs=sess_dirs + ["store"])
add("report_file", ["zzzz9999", store()], env=ENV_SESS, dirs=["store"])
add("append_report", ["abcd1234xx", store(), "wiersz  \n\n"], env=ENV_SESS, dirs=sess_dirs, read=["sessions/2026-11-18-abcd1234/nadzor-raport.md"])
add("append_report", ["abcd1234xx", store(), "drugi"], env=ENV_SESS, dirs=sess_dirs, files={"sessions/2026-11-18-abcd1234/nadzor-raport.md": "# stary\n"}, read=["sessions/2026-11-18-abcd1234/nadzor-raport.md"])
add("append_report", ["zzzz9999", store(), "do skrzynki"], env=ENV_SESS, dirs=["store"], read=["store/nadzor/nadzor-raport.md"])
add("entry", [mailbox(wpisy=[{"czas": 1.0, "tekst": "t%d" % i, "pokazany": True} for i in range(70)]), "abcd1234xx", store(), "tekst"], env=ENV_SESS, dirs=sess_dirs, read=["sessions/2026-11-18-abcd1234/nadzor-raport.md"])

# Ta sekcja dotyczy tematu „Klasyfikacja”.
for tool, inp in [("Edit", {"file_path": "/a/b.py"}), ("Write", {"file_path": "/a/work/x.md"}), ("Write", {"file_path": "/tmp/x"}), ("Write", {"file_path": "/tmp/sub/x"}), ("MultiEdit", {"path": "/src/x"}),
                  ("NotebookEdit", {"notebook_path": "/n.ipynb"}), ("Edit", {}), ("mcp__Danaco__Edit", {"file_path": "/p/q"}), ("mcp__Danaco__Write", {"file_path": "/p/.git/x"}),
                  ("Bash", {"command": "git commit -m x"}), ("Bash", {"command": "git -C /x commit -am y"}), ("Bash", {"command": "ls"}), ("Bash", {"command": "echo a > /x/file"}),
                  ("Bash", {"command": "echo a > /dev/null"}), ("Bash", {"command": "echo a 2>&1"}), ("Bash", {"command": "sed -i s/a/b/ f"}), ("Bash", {"command": "sudo rm -rf x"}),
                  ("Bash", {"command": "cp a b"}), ("Bash", {"command": "cp a /tmp/b\necho x"}), ("PowerShell", {"command": "touch x"}), ("Bash", {"command": "cat f >> g"}), ("Bash", {"command": "x" * 400 + "\nmv a b"}),
                  ("Read", {"file_path": "/x"}), ("Task", {"command": "git commit"}), ("mcp__Danaco__Bash", {"command": "mkdir /x/y"}), ("Bash", {"command": "ls; npm install foo"}), ("Bash", {})]:
    add("write_event", [tool, inp])
for cmd in ["pytest tests", "ls", "cd x && pytest -q tests/a.py", "go test ./...", "bun test", "npm test", "ufw status", "chmod 600 x", "echo zapora", "sudo iptables -L", "ss -tlnp", "hardening"]:
    add("tests", [cmd, "/work"])
    add("classify", [("Bash"), {"command": cmd}, "/work"], id="classify-" + cmd)
for tool, inp in [("Agent", {"description": "Zbadaj  moduł X", "prompt": "Przeczytaj plik a.py, b.py oraz c.py", "subagent_type": "researcher"}), ("Task", {"prompt": "ab cd ef gh"}), ("Task", {}),
                  ("Agent", {"description": "ŻÓŁĆ gęślą jaźń. Żółć! ...:::---abc---::: abcd"}), ("Read", {"file_path": "/x"}), ("mcp__Danaco__Agent", {"prompt": "wiele słów powyżej czterech znaków"})]:
    add("classify", [tool, inp, ""])
    add("words", [inp])
add("similarity", [[], ["a"]])
add("similarity", [["a", "b"], ["a", "c"]])
add("similarity", [["a", "a"], ["a"]])
add("similarity", [["a"], ["a"]])
for text in ["", "Traceback (most recent call last):\nValueError: x 12", "ok\nError: file /a/b/c.py line 12 failed", "no error here", "Permission denied: /etc/shadow 777", "fatal: not a git repo", "x\nERROR 500\nError 600", "Błąd: nie powiodło się", "nie powiodł się 12/34"]:
    add("error_text", [text])

# Ta sekcja dotyczy tematu „Transkrypty”.
def entry(kind, content, ts="2026-11-18T10:20:30Z", **extra):
    d = {"type": kind, "timestamp": ts, "message": {"content": content}}
    d.update(extra)
    return json.dumps(d, ensure_ascii=False)


def tool_use(i, name, inp):
    return {"type": "tool_use", "id": i, "name": name, "input": inp}


T1 = "\n".join([
    entry("user", "Zrób proszę zadanie " + "x" * 600),
    entry("user", "meta", isMeta=True),
    entry("assistant", [{"type": "text", "text": "Zaczynam pracę nad plikiem"}, tool_use("u1", "Edit", {"file_path": "/p/a.py"}), tool_use("u2", "Bash", {"command": "pytest tests/x.py"})], "2026-11-18T10:20:31Z"),
    entry("user", [{"type": "tool_result", "tool_use_id": "u2", "is_error": True, "content": "Traceback: boom 12 /a/b.py"}], "2026-11-18T10:20:32Z"),
    entry("user", [{"type": "tool_result", "tool_use_id": "u1", "is_error": False, "content": "ok"}], "2026-11-18T10:20:33Z"),
    entry("assistant", [{"type": "text", "text": "   "}, tool_use("u3", "Agent", {"description": "Zbadaj moduł", "prompt": "szczegóły zadania"}), {"type": "x"}, "nie dict"], "2026-11-18T10:20:34Z"),
    entry("user", [{"type": "tool_result", "tool_use_id": "u3", "is_error": True, "content": [{"type": "text", "text": "Error: x"}, {"type": "image"}]}], "2026-11-18T10:20:35Z"),
    "nie json", "", "   ", entry("assistant", "tekst", "złyczas"), entry("system", [], "2026-11-18T10:20:36Z"),
]) + "\n"
files = {"t/main.jsonl": T1 + '{"type": "assistant"', "t/main/subagents/agent-abcdef123456789.jsonl": entry("assistant", [tool_use("s1", "Bash", {"command": "ls"})]) + "\n",
         "t/main/subagents/other.jsonl": "x\n"}
add("transcripts", ["{SB}/t/main.jsonl"], files=files)
add("transcripts", [""])
add("review_file", ["{SB}/t/main.jsonl", "główny", 0, "/w"], files=files)
add("review_file", ["{SB}/t/main.jsonl", "główny", 5, "/w"], files=files)
add("review_file", ["{SB}/t/main.jsonl", "główny", 999999, "/w"], files=files)
add("review_file", ["{SB}/t/nope.jsonl", "główny", 3, "/w"], files=files)
add("review_file", ["{SB}/t/list.jsonl", "główny", 0, "/w"], files={"t/list.jsonl": "[1, 2]\n"}, id="review-list-entry")
add("review_file", ["{SB}/t/bad.jsonl", "główny", 0, "/w"], files={"t/bad.jsonl": {"bytes_hex": "7b22 74 79 70 65 22 3a 22 75 22 7d ff 0a".replace(" ", "")}}, id="review-bad-utf8")
data0 = mailbox(transkrypt="{SB}/t/main.jsonl", cwd="/w", od=T0 - 5000)
add("collect", [copy.deepcopy(data0), BASE_CONF], files=files)
d1 = mailbox(transkrypt="{SB}/t/main.jsonl", cwd="/w", zdarzenia=[ev(T0 - 100, pol="p1", id="u2"), ev(T0 - 90, id="x", blad="b", narz="wynik")], offsety={"{SB}/t/main.jsonl": 0})
add("collect", [d1, dict(BASE_CONF, skrot_znakow=400, zdarzenia_pamiec=3)], files=files)
add("collect", [copy.deepcopy(data0), dict(BASE_CONF, zdarzenia_pamiec=0)], files=files)
add("collect", [mailbox(), BASE_CONF], files=files)

# Ta sekcja dotyczy tematu „Wskaźniki”.
many = [ev(T0 - 3000 + i, test="t1", id="a%d" % i) for i in range(3)] + [ev(T0 - 2000 + i, agent=["alfa", "beta", "gamma"], id="b%d" % i) for i in range(2)] \
    + [ev(T0 - 1000 + i, narz="wynik", blad="e1", pol=("cmd1" if i == 3 else "cmd0"), id="c%d" % i) for i in range(4)]
add("indicators", [mailbox(zdarzenia=many), BASE_CONF, T0])
add("indicators", [mailbox(zdarzenia=many + [ev(T0 - 500, zmiana=True)]), BASE_CONF, T0])
add("indicators", [mailbox(zdarzenia=[ev(T0 - 4000 + i, id="n%d" % i) for i in range(45)], od=T0 - 5000), BASE_CONF, T0])
add("indicators", [mailbox(zdarzenia=[ev(T0 - 40 + i, bezp=(i % 2 == 0), id="s%d" % i) for i in range(12)]), BASE_CONF, T0])
add("indicators", [mailbox(zdarzenia=[ev(T0 - 40 + i, bezp=(i % 2 == 0), id="s%d" % i) for i in range(12)]), dict(BASE_CONF, progi=dict(BASE_CONF["progi"], bezpieczenstwo_okno=0)), T0])
add("indicators", [mailbox(), BASE_CONF, None])
add("indicators", [mailbox(zdarzenia=[ev(T0 - 500, agent=["aaaa", "bbbb", "cccc", "dddd", "eeee"]), ev(T0 - 400, agent=["aaaa", "bbbb", "cccc", "dddd", "ffff"]), ev(T0 - 300, agent=["zzzz"])]), BASE_CONF, T0])
for rodzaj, extra in [("test", {"sygnatura": "t1"}), ("agent", {"slowa": ["alfa", "beta", "gamma"]}), ("blad", {"sygnatura": "e1"}), ("bez-zmian", {}), ("model", {})]:
    add("repeat_after", [mailbox(zdarzenia=many), remark(rodzaj=rodzaj, dostarczona=T0 - 2500.0, **extra)])
    add("repeat_after", [mailbox(zdarzenia=many), remark(rodzaj=rodzaj, dostarczona=T0, **extra)])
for rodzaj in ("test", "agent", "blad", "bez-zmian", "bezpieczenstwo", "x"):
    add("template", [{"rodzaj": rodzaj, "opis": "opis " + rodzaj}])
add("open_issue", [mailbox(uwagi=[remark("r1", "s1", "poprawiona"), remark("r2", "s1", "czeka"), remark("r3", "s2", "dostarczona")]), "s1"])
add("open_issue", [mailbox(uwagi=[remark("r1", "s1", "poprawiona")]), "s1"])
for text in ["[Danaco Official Agent — w imieniu Danaco Official] Zrób to", "Danaco Admin Official - w imieniu Danaco Official: x", "bez podpisu", "  wiele   spacji \n i nowych linii ", "danaco official agent — w imieniu", None, 5]:
    add("clean_signature", [text if text is not None else ""])
add("text_for_agent", ["[Danaco Official Agent — w imieniu X] " + "a" * 600, "b" * 500])

# Ta sekcja dotyczy tematu „Podpis”.
out = json.dumps({"uwagi": [{"tresc": "Treść A", "nakaz": "Nakaz A", "sprawa": "s"}, {"tresc": "Treść B"}, {"nakaz": "bez treści"}, "x"]})
sha = hashlib.sha256(out.encode()).hexdigest()
SCOPE = "danaco-agent-supervisor-aaaaaaaa"
marker_ok = {SCOPE: {"result_sha256": sha, "account": "danaco-official", "profile": "danaco-official/subagent-verifier-danaco-official"}}
marker_bad = {SCOPE: {"result_sha256": sha, "account": "x", "profile": "danaco-official/subagent-verifier-danaco-official"}}
sdata = mailbox(przeglady={SCOPE: {"sha256": sha, "wyjscie": out, "czas": T0}})
signed = remark("r1", tresc="Treść A", nakaz="Nakaz A", dowod={"zakres": SCOPE, "sha256": sha})
signed_b = remark("r2", tresc="Treść B", nakaz="", dowod={"zakres": SCOPE, "sha256": sha})
other = remark("r3", tresc="inna", nakaz="", dowod={"zakres": SCOPE, "sha256": sha})
nodow = remark("r4", dowod=None)
badhash = remark("r5", tresc="Treść A", nakaz="Nakaz A", dowod={"zakres": SCOPE, "sha256": "0" * 64})
for mk, label in ((marker_ok, "ok"), (marker_bad, "bad"), (None, "none")):
    env = {"STUB_MARKER": "{SB}/marker.json"} if mk else {}
    mfiles = {"marker.json": json.dumps(mk)} if mk else {}
    for e in (signed, signed_b, other, nodow, badhash):
        add("signed", [e, sdata, BASE_CONF], env=env, files=mfiles, id="signed-%s-%s" % (label, e["id"]))
    add("header", [[signed, signed_b], sdata, BASE_CONF], env=env, files=mfiles, id="header-" + label)
    add("header", [[signed, other], sdata, BASE_CONF], env=env, files=mfiles, id="header-mixed-" + label)
    add("header", [[], sdata, BASE_CONF], env=env, files=mfiles, id="header-empty-" + label)
    add("text_remarks", [[signed, signed_b], sdata, BASE_CONF], env=env, files=mfiles, id="text-remarks-" + label)
add("texts_with_result", [out])
add("texts_with_result", ["nie json"])
add("texts_with_result", ['{"uwagi": 5}'])
add("texts_with_result", ['{"uwagi": [{"tresc": 5, "nakaz": null}]}'])
add("remember_review", [mailbox(), {"zakres": SCOPE, "sha256": sha}, out])
add("remember_review", [mailbox(), None, out])
add("remember_review", [mailbox(), {"zakres": SCOPE, "sha256": sha}, None])
rv = {"s%d" % i: {"sha256": "x", "wyjscie": "o", "czas": float(i)} for i in range(8)}
add("remember_review", [mailbox(przeglady=rv, uwagi=[remark(dowod={"zakres": "s0", "sha256": "x"})], blokady=[{"dowod": {"zakres": "s1"}}]), {"zakres": "nowy", "sha256": "y"}, "wyjście"])
add("new_remark", [mailbox(), "s", "zauważyłem [Danaco Official Agent — w imieniu X]", "treść", "nakaz", {"rodzaj": "test", "sygnatura": "sg", "slowa": ["a"], "polecenie": "p"}, {"zakres": SCOPE, "sha256": sha}])
add("new_remark", [mailbox(uwagi=[remark("r%d" % i) for i in range(85)]), "s", "z", "t", "n"])

# Ta sekcja dotyczy tematu „Rozliczanie”.
issues = [{"sprawa": "test:abc", "rodzaj": "test", "sygnatura": "abc", "ile": 3, "opis": "test powtórzony"},
          {"sprawa": "agent:xyz", "rodzaj": "agent", "sygnatura": "xyz", "slowa": ["alfa", "beta"], "ile": 2, "opis": "agenci"},
          {"sprawa": "blad:e1", "rodzaj": "blad", "sygnatura": "e1", "ile": 3, "polecenie": "cmd0", "opis": "błąd"},
          {"sprawa": "bez-zmian", "rodzaj": "bez-zmian", "sygnatura": "", "ile": 50, "opis": "bez zmian"},
          {"sprawa": "bezpieczenstwo", "rodzaj": "bezpieczenstwo", "sygnatura": "", "ile": 9, "opis": "bezp"}]
delivered = [remark("r1", "test:abc", "dostarczona", dostarczona=T0 - 600.0, kroki=5), remark("r2", "agent:xyz", "dostarczona", rodzaj="agent", sygnatura="xyz", slowa=["alfa", "beta"], dostarczona=T0 - 100.0),
             remark("r3", "bez-zmian", "dostarczona", rodzaj="bez-zmian", dostarczona=T0 - 600.0, kroki=20), remark("r4", "inne", "dostarczona", rodzaj="model", dostarczona=T0 - 10.0),
             remark("r5", "blad:e1", "dostarczona", rodzaj="blad", sygnatura="e1", polecenie="cmd0", dostarczona=T0 - 600.0, kroki=1), remark("r6", "bezpieczenstwo", "dostarczona", rodzaj="bezpieczenstwo", dostarczona=T0 - 600.0, kroki=20)]
base_state = mailbox(uwagi=delivered, zdarzenia=many, wyciszone=["stara"], epoka=2)
for name, iss, ev_map in [("all-active", issues, {}), ("none-active", [], {}), ("model-improved", issues[:1], {"r4": "poprawil"}), ("model-ignored", [], {"r4": "zignorowal", "r3": "zignorowal"}),
                          ("model-both", issues, {"r4": "poprawil", "r1": "poprawil"})]:
    add("settle", [copy.deepcopy(base_state), "abcd1234xx", store(), BASE_CONF, iss, ev_map, T0], env=ENV_SESS, dirs=sess_dirs, read=["sessions/2026-11-18-abcd1234/nadzor-raport.md"], id="settle-" + name)
ign = [remark("r%d" % i, "test:abc", "zignorowana") for i in range(2)] + [remark("rx", "test:abc", "dostarczona", dostarczona=T0 - 100.0)]
add("settle", [mailbox(uwagi=ign, zdarzenia=many), "abcd1234xx", store(), BASE_CONF, issues, {}, T0], env=ENV_SESS, dirs=sess_dirs, read=["sessions/2026-11-18-abcd1234/nadzor-raport.md"], id="settle-escalate")
add("settle", [mailbox(uwagi=ign, zdarzenia=many, eskalacja={"status": "nowa"}), "abcd1234xx", store(), BASE_CONF, issues, {}, T0], env=ENV_SESS, dirs=sess_dirs, id="settle-escalate-existing")
for kind, extra in [("test", {}), ("agent", {"slowa": ["x"]}), ("blad", {"polecenie": "c"}), ("blad", {"polecenie": ""}), ("bez-zmian", {}), ("model", {})]:
    add("block", [mailbox(blokady=[{"sprawa": "test:abc"}], epoka=3), "abcd1234xx", store(), remark(rodzaj=kind, **extra)], env=ENV_SESS, dirs=sess_dirs, read=["sessions/2026-11-18-abcd1234/nadzor-raport.md"], id="block-" + kind)
res = {"ocena": "Ocena [Danaco Official Agent — w imieniu X] ogólna", "wskazowka": "wskazówka", "ocena_uwag": [{"id": "r4", "wynik": "poprawil"}, "x", {"id": "r3", "wynik": "zignorowal"}],
       "uwagi": [{"sprawa": "test:abc", "tresc": "model test", "nakaz": "naprawa", "co_zauwazylem": "co"}, {"sprawa": "wlasna sprawa!", "tresc": "własna"}, {"sprawa": "inna 2", "tresc": "druga", "nakaz": "n"},
             {"sprawa": "trzecia", "tresc": "t3"}, {"sprawa": "czwarta", "tresc": "t4"}, "x", {"sprawa": "pusta"}]}
add("apply_evaluation", [mailbox(uwagi=[]), "abcd1234xx", store(), BASE_CONF, issues, res, T0, {"zakres": SCOPE, "sha256": sha}], env=ENV_SESS, dirs=sess_dirs, read=["sessions/2026-11-18-abcd1234/nadzor-raport.md"])
add("apply_evaluation", [mailbox(uwagi=[]), "abcd1234xx", store(), BASE_CONF, issues, None, T0], env=ENV_SESS, dirs=sess_dirs)
add("apply_evaluation", [mailbox(uwagi=[remark("o1", "test:abc", "czeka"), remark("o2", "agent:xyz", "poprawiona", czas=T0 - 10)], wyciszone=["bez-zmian"], blokady=[{"sprawa": "blad:e1", "epoka": 2}], epoka=2),
                         "abcd1234xx", store(), BASE_CONF, issues, res, T0], env=ENV_SESS, dirs=sess_dirs)
add("is_locked", [mailbox(epoka=1, blokady=[{"sprawa": "a", "rodzaj": "test", "sygnatura": "abc", "epoka": 1}, {"sprawa": "b", "rodzaj": "blad", "polecenie": "p1", "epoka": 1},
                                           {"sprawa": "c", "rodzaj": "agent", "slowa": ["alfa", "beta"], "epoka": 1}, {"sprawa": "d", "rodzaj": "test", "sygnatura": "zzz", "epoka": 0}]), {"test": "abc"}])
add("is_locked", [mailbox(epoka=1, blokady=[{"sprawa": "b", "rodzaj": "blad", "polecenie": "p1", "epoka": 1}]), {"pol": "p1"}])
add("is_locked", [mailbox(epoka=1, blokady=[{"sprawa": "c", "rodzaj": "agent", "slowa": ["alfa", "beta"], "epoka": 1}]), {"agent": ["alfa", "beta", "x"]}])
add("is_locked", [mailbox(epoka=1, blokady=[{"sprawa": "d", "rodzaj": "test", "sygnatura": "zzz", "epoka": 0}]), {"test": "zzz"}])

# Ta sekcja dotyczy tematu „Hooki”.
event = {"tool_name": "Edit", "tool_input": {"file_path": "/p/a.py"}, "transcript_path": "{SB}/t/main.jsonl", "cwd": "/w"}
boxed = mailbox(transkrypt="x", uwagi=[remark("r1", status="czeka"), remark("r2", status="czeka", dowod={"zakres": SCOPE, "sha256": sha}, tresc="Treść A", nakaz="Nakaz A")], wpisy=[{"czas": 1.0, "tekst": "wiersz", "pokazany": False}],
                pytania=[{"id": "p1", "klucz": "k", "czas": T0, "tekst": "pyt", "odpowiedz": "odp", "pokazana": False}], przeglady=sdata["przeglady"])
for agent in (False, True):
    add("at_tool", [event, "s1", store(), agent], files={"store/nadzor/s1.json": json.dumps(boxed)}, env={"STUB_MARKER": "{SB}/marker.json"} | ENV_SESS, dirs=sess_dirs + ["store"], read=["store/nadzor/s1.json"], id="at-tool-%s" % agent)
    add("at_tool", [dict(event, tool_name="Read", tool_input={"file_path": "/x"}), "s1", store(), agent], files={"store/nadzor/s1.json": json.dumps(mailbox(transkrypt="x"))}, read=["store/nadzor/s1.json"], id="at-tool-idle-%s" % agent)
    add("at_tool", [dict(event, tool_name="Read", tool_input={"file_path": "/x"}), "s1", store(), agent], read=["store/nadzor/s1.json"], id="at-tool-nobox-%s" % agent)
    add("at_tool", [{"tool_name": "Bash", "tool_input": {"command": "pytest a"}}, "s1", store(), agent], files={"store/nadzor/s1.json": json.dumps(mailbox(transkrypt="x", epoka=1, blokady=[{"sprawa": "t", "rodzaj": "test", "sygnatura": hashlib.sha1("\n".join(["|pytest a"]).encode()).hexdigest()[:8], "epoka": 1, "powod": "powód"}]))},
        read=["store/nadzor/s1.json"], id="at-tool-blocked-%s" % agent, env=ENV_SESS)
add("at_tool", [{}, "s1", store(), False], read=["store/nadzor/s1.json"], id="at-tool-empty-event")
add("at_prompt", [{"transcript_path": "/tr", "cwd": "/w"}, "s1", store()], files={"store/nadzor/s1.json": json.dumps(boxed)}, env={"STUB_MARKER": "{SB}/marker.json"} | ENV_SESS, dirs=sess_dirs, read=["store/nadzor/s1.json"])
add("at_prompt", [{}, "s1", store()], read=["store/nadzor/s1.json"], id="at-prompt-empty")
add("deliver", [mailbox(), "abcd1234xx", store(), [remark("r1"), remark("r2", nakaz="")]], env=ENV_SESS, dirs=sess_dirs)
add("answers", [mailbox(pytania=[{"id": "p", "klucz": "k", "czas": 1.0, "tekst": "t" * 120, "odpowiedz": "odp", "pokazana": False}, {"id": "q", "klucz": "k", "czas": 1.0, "tekst": "t", "odpowiedz": "o", "pokazana": True}])])
add("rows", [mailbox(wpisy=[{"czas": 1.0, "tekst": "a", "pokazany": False}, {"czas": 1.0, "tekst": "b", "pokazany": True}])])

# Ta sekcja dotyczy tematu „Model”.
gateway_ok = json.dumps({"returncode": 0, "stdout": json.dumps({"ocena": "ok", "uwagi": []}), "stderr": "",
                        "origin": {"scope": SCOPE, "profile": "danaco-official/subagent-verifier-danaco-official", "sha256": "ab"}})
gateway_env = {"STUB_GATEWAY": "{SB}/stub.json"}
conf2 = dict(BASE_CONF)
add("call_model", ["prompt", "mm", conf2], env=gateway_env, files={"stub.json": gateway_ok}, id="model-gateway")
add("call_model", ["prompt", "mm", conf2, True], env=gateway_env, files={"stub.json": json.dumps({"returncode": 0, "stdout": "zwykły tekst", "stderr": ""})}, id="model-gateway-raw")
add("call_model", ["prompt", "mm", conf2, True], env=gateway_env, files={"stub.json": json.dumps({"returncode": 0, "stdout": json.dumps({"result": " tekst z koperty "}), "stderr": ""})}, id="model-gateway-raw-envelope")
add("call_model", ["prompt", "mm", conf2, True], env=gateway_env, files={"stub.json": json.dumps({"returncode": 0, "stdout": json.dumps([1]), "stderr": ""})}, id="model-gateway-raw-list")
add("call_model", ["prompt", "mm", conf2], env=gateway_env, files={"stub.json": json.dumps({"returncode": 0, "stdout": "bez json", "stderr": ""})}, id="model-gateway-nojson")
add("call_model", ["prompt", "mm", conf2], env=gateway_env, files={"stub.json": json.dumps({"returncode": 3, "stdout": "x", "stderr": "błąd"})}, id="model-gateway-exit")
add("call_model", ["prompt", "mm", dict(conf2, miejsca={})], env=gateway_env, files={"stub.json": gateway_ok}, id="model-noprofile")
add("call_model", ["prompt", "mm", dict(conf2, miejsce="x/y")], env=gateway_env, files={"stub.json": gateway_ok}, id="model-profile-override")
override = {"DANACO_SUPERVISOR_PROGRAM": "{SB}/prog.sh"}
for body, name in [('cat >/dev/null; printf \'%s\' \'{"ocena": "z programu"}\'', "ok"), ("cat >/dev/null; echo bad >&2; exit 2", "exit"), ("cat >/dev/null; sleep 5", "timeout"), ("cat >/dev/null; echo tekst", "text")]:
    add("call_model", ["prompt ż", "mm", conf2, name == "text"], env=override, files={"prog.sh": "#!/bin/sh\n" + body + "\n"}, executable=["prog.sh"], id="model-override-" + name)
add("transcript_path", ["/orig", "abcd1234xx"], env=ENV_SESS, dirs=sess_dirs, files={"sessions/2026-11-18-abcd1234/transkrypt.jsonl": "x"})
add("transcript_path", ["/orig", "abcd1234xx"], env=ENV_SESS, dirs=sess_dirs)
state = {"praca": {"zlecenie": "Zrób  to " + "x" * 2000}}
settings = {"wlaczony": True, "model": "claude-opus-5-5", "model_nazwa": "opus-5-5", "minuty": 5, "wytyczne": "wytyczne X"}
pd = mailbox(transkrypt="{SB}/tr/main.jsonl", cwd="/w", cykl=3, od=T0 - 3600, wskazowki=["w1", "w2"], ocena="poprzednia", uwagi=[remark("r%d" % i) for i in range(10)],
             pytania=[{"id": "p", "klucz": "k", "czas": 1.0, "tekst": "pytanie " * 50, "odpowiedz": "odpowiedź " * 50, "pokazana": True}])
pfiles = {"tr/main.jsonl": "x", "tr/transcript-files/subagents/a.jsonl": "x", "sessions/2026-11-18-abcd1234/work/plan-dowod.md": "plan", "rej.md": "x", "ev.json": json.dumps({"rejestr_decyzji": "{SB}/rej.md"})}
penv = ENV_SESS | {"DANACO_EVIDENCE_CONFIG": "{SB}/ev.json"}
add("prompt_review", [pd, settings, state, issues[:2], ["linia 1", "linia 2"], BASE_CONF, "abcd1234xx"], env=penv, files=pfiles, dirs=sess_dirs, id="prompt-review-full")
add("prompt_review", [mailbox(), {}, {}, [], [], BASE_CONF, "zzzz9999"], env=ENV_SESS, id="prompt-review-empty")
add("prompt_questions", [pd, settings, {"tekst": "Jak idzie?"}, "abcd1234xx"], env=penv, files=pfiles, dirs=sess_dirs, id="prompt-questions-full")
add("prompt_questions", [mailbox(), {}, {"tekst": "Jak?"}, "zzzz9999"], env=ENV_SESS, id="prompt-questions-empty")

# Ta sekcja dotyczy tematu „Obrót pętli”.
rot_files = {"tr/main.jsonl": T1, "prog.sh": '#!/bin/sh\ncat >/dev/null\nprintf \'%s\' \'{"ocena": "dobrze", "wskazowka": "wsk", "uwagi": [{"sprawa": "test:%s", "tresc": "popraw", "nakaz": "zrób"}], "ocena_uwag": []}\'\n'}
renv = ENV_SESS | override | {"DANACO_SUPERVISOR_CONFIG": "{SB}/sup.json"}
rot_files["sup.json"] = json.dumps({"czas_przegladu_s": 3, "odpytywanie_s": 0, "ponowienie_po_bledzie_s": 90})
rstate = {"nadzor": settings, "praca": {"zlecenie": "z"}}
revent = {"session_id": "abcd1234xx", "transcript_path": "{SB}/tr/main.jsonl", "cwd": "/w"}
for name, box, st, extra in [("disabled", None, {"nadzor": {"wlaczony": False}}, {}), ("nodata", None, {}, {}), ("first-review", None, rstate, {}),
                             ("question", mailbox(pytania=[{"id": "p1", "klucz": "k", "czas": T0, "tekst": "Jak?", "odpowiedz": None, "pokazana": False}]), rstate, {}),
                             ("waiting-minutes", mailbox(ostatni_cykl=T0 - 10, pierwszy=False), rstate, {}), ("waiting-errors", mailbox(bledy=1, ostatni_cykl=T0 - 10), rstate, {}),
                             ("nothing-new", mailbox(pierwszy=False, transkrypt="{SB}/tr/main.jsonl", offsety={"{SB}/tr/main.jsonl": len(T1.encode())}), rstate, {}),
                             ("errors", None, rstate, {"env": {"DANACO_SUPERVISOR_PROGRAM": "{SB}/none.sh"}})]:
    files2 = dict(rot_files)
    if box is not None:
        files2["store/nadzor/s1.json"] = json.dumps(box)
    env2 = dict(renv)
    env2.update(extra.get("env", {}))
    add("one_rotation", [revent, "s1", store(st), BASE_CONF], files=files2, executable=["prog.sh"], env=env2, dirs=sess_dirs + ["store"], read=["store/nadzor/s1.json", "sessions/2026-11-18-abcd1234/nadzor-raport.md"], id="rotation-" + name)
add("one_rotation", [revent, "s1", store(rstate), dict(BASE_CONF, czas_przegladu_s=2), T0 + 100000], files=rot_files, executable=["prog.sh"], env=renv, dirs=sess_dirs + ["store"],
    read=["store/nadzor/s1.json"], id="rotation-explicit-time")
add("loop", [revent, 999999, store(rstate), "s1"], files=rot_files, env=renv, dirs=["store"], id="loop-client-gone")
add("loop", [revent, None, store({"nadzor": {"wlaczony": False}}), "s1"], files=rot_files, env=renv, dirs=["store"], id="loop-disabled")
add("loop", [revent, 1, store({"nadzor": {"wlaczony": False}}), "s1"], files=rot_files, env=renv, dirs=["store"], id="loop-client-alive-disabled")

with open("cases-supervisor.json", "w", encoding="utf-8") as f:
    json.dump(cases, f, ensure_ascii=False)
print(len(cases))
