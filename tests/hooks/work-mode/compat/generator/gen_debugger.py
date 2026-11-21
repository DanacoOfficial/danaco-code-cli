# Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
# (c) 2026 Danaco Official. All rights reserved.
# Danaco Code
# Version: 1.1.0
#
# Generator przypadków modułu debugger: zapisuje cases-debugger.json dla nagrywania pierwowzoru.

import json

cases = []


def add(fn, args=None, **kw):
    cases.append(dict(fn=fn, args=args if args is not None else [], **kw))


GIT_ENV = {"GIT_AUTHOR_DATE": "2026-01-01T00:00:00+0000", "GIT_COMMITTER_DATE": "2026-01-01T00:00:00+0000", "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_NOSYSTEM": "1"}
G = "git -c user.name=T -c user.email=t@t.t -c commit.gpgsign=false"
SETUP_REPO = [
    "mkdir -p repo && cd repo && git init -q -b main",
    "cd repo && printf 'print(1)\\nprint(2)\\n' > a.py && printf 'x = 1\\n' > bad.py && printf 'no newline' > c.txt && mkdir -p src node_modules && printf 'y\\n' > src/m.ts && printf 'z\\n' > node_modules/n.js && " + G + " add -A && " + G + " commit -q -m first",
    "cd repo && printf 'late\\n' > late.py && " + G + " add -A && " + G + " commit -q -m second",
    "cd repo && printf 'untracked1\\n' > u1.py && printf 'untracked2\\n' > u2.py && printf '\\0bin' > bin.py && touch -d '2026-01-02 00:00:00' u2.py && touch -d '2026-01-03 00:00:00' u1.py",
]
FILES_PROG = {"prog.py": """#!/usr/bin/python3
import json, os, re, sys
prompt = sys.stdin.read()
m = re.search(r'[A-Za-z0-9_/.-]+\\.py', prompt)
f = m.group(0) if m else ''
lines = open(f, encoding='utf-8', errors='replace').read().splitlines() if f and os.path.exists(f) else []
usterki = []
if f == 'bad.py':
    with open(f, 'a', encoding='utf-8') as h:
        h.write('# poprawione\\n')
    usterki = [{"wiersz": 1, "opis": "błąd w zmiennej", "poprawka": "dopisano komentarz"}]
cover = os.environ.get('COVER_MODE', 'full')
shown = lines if cover == 'full' else lines[:1]
text = '\\n'.join('%6d\\t%s' % (i + 1, l) for i, l in enumerate(shown))
print(json.dumps({"type": "assistant", "message": {"content": [{"type": "tool_use", "id": "t1", "name": "Read", "input": {"file_path": f}}]}}))
print(json.dumps({"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": "t1", "content": text}]}}))
print(json.dumps({"type": "result", "result": json.dumps({"usterki": usterki, "podsumowanie": "ok"})}))
"""}


def config_file(**kw):
    c = {"czas_pliku_s": 20, "proby_pliku": 2, "ponowienie_po_bledzie_s": 1, "odpytywanie_s": 1, "co_ile_raport": 2}
    c.update(kw)
    return json.dumps(c)


# Ta sekcja dotyczy tematu „Argument i konfiguracja”.
add("configuration")
for text in ['{"proby_pliku": 5, "x": 1}', "zły", "[1]", '{"rozszerzenia": [".zig"]}', "[]", '""']:
    add("configuration", env={"DANACO_DEBUG_CONFIG": "{SB}/d.json"}, files={"d.json": text}, id="conf-" + text[:10])
for arg in ["", "opus-4-8", "[opus-4-8]", "[opus-4-8]+[uwagi]", "[src/]", "[src/ lib/*.py]", "[x y]", "[nieznany]", "[]+[src/a.py, b.ts uwaga tu]", "uwagi bez nawiasów", "a.py b.py", "src/ z uwagami",
            "[opus-5-5]+[src/a.py;]", "[ opus-4-8 ] + [ a/b ]", "[a]+[b]+[c]", "[x" , "[claude-opus-4-8]+[docs/**/*.md ważne]", " [opus-4-8]\n"]:
    add("parse_argument", [arg], id="parse-" + arg)
for settings in [{}, {"model": "m"}, {"model_nazwa": "opus-4-8", "zakres": ["a", "b"], "uwagi": "dużo"}, {"model_nazwa": "x", "zakres": [], "uwagi": ""}]:
    add("settings_description", [settings])

# Ta sekcja dotyczy tematu „Ścieżki i pliki”.
for path in ["/danaco-nexus/danaco-projects/foo/bar", "/danaco-nexus/danaco-projects/foo", "/danaco-nexus/danaco-projects", "/tmp/x/y", "/a/danaco-projects/p/q/r"]:
    add("directory", [path])
add("directory", ["{SB}/danaco-projects/proj/repo"], dirs=["danaco-projects/proj/repo"])
add("directory", ["{SB}/link"], setup=["mkdir -p real/danaco-projects/p/repo && ln -s real/danaco-projects/p/repo link"])
for rel in ["a.py", "src/m.ts", "node_modules/x.js", "a/node_modules/b/c.js", "build/x.py", "x.min.js", "Dockerfile", "Makefile", "a/Dockerfile", "readme.md", "x.PY", "dir/x.generated.go", "a_pb2.py", "f.lock", ".git/x.py", "debugowanie/x.py", "noext", "a.b.c.ts"]:
    add("code_file", [rel, {"rozszerzenia": [".py", ".ts", ".js", ".go"], "bez_rozszerzenia": ["Dockerfile", "Makefile"], "wykluczone_katalogi": ["node_modules", "build", ".git", "debugowanie"],
                          "wykluczone_pliki": ["*.min.js", "*.generated.*", "*_pb2.py", "*.lock"]}])
for name, content in {"small.txt": "abc\n", "nul.bin": {"bytes_hex": "6100620a"}, "many.txt": "x\n" * 30, "big.txt": "x" * 100}.items():
    add("reasonable", ["{SB}/" + name, {"max_bajtow": 50, "max_wierszy": 20}], files={name: content}, id="reasonable-" + name)
add("reasonable", ["{SB}/nope", {"max_bajtow": 50, "max_wierszy": 20}])
add("reasonable", ["{SB}/n.txt", {"max_bajtow": 50, "max_wierszy": 20}], files={"n.txt": {"bytes_hex": "00" + "61" * 10}}, id="reasonable-nul-first")
for rel, scope in [("a.py", []), ("src/m.ts", ["src"]), ("src/m.ts", ["src/"]), ("src/m.ts", ["*.ts"]), ("src/m.ts", ["m.ts"]), ("src/m.ts", ["lib"]), ("src/m.ts", ["/src/m.ts/"]), ("srcx/m.ts", ["src"]), ("a.py", ["*.py", "x"])]:
    add("in_scope", [rel, scope])
add("file_hash", ["{SB}/f.txt"], files={"f.txt": "abc"})
add("file_hash", ["{SB}/nope"])
add("file_hash", ["{SB}"])
add("exclusion", ["{SB}/repo", "{SB}/repo/danaco-debug"], setup=SETUP_REPO[:1], env=GIT_ENV, read=["repo/.git/info/exclude"], files={}, dirs=["repo/.git/info", "repo/danaco-debug"], id="exclusion-inside")
add("exclusion", ["{SB}/repo", "{SB}/repo/.git/danaco-x"], dirs=["repo/.git/info", "repo/.git/danaco-x"], read=["repo/.git/info/exclude"], id="exclusion-in-git")
add("exclusion", ["{SB}/repo", "{SB}/other"], dirs=["repo/.git/info", "other"], read=["repo/.git/info/exclude"], id="exclusion-outside")
add("exclusion", ["{SB}/repo", "{SB}/repo/dbg"], dirs=["repo/.git/info", "repo/dbg"], files={"repo/.git/info/exclude": "dbg/\n"}, read=["repo/.git/info/exclude"], id="exclusion-present")

# Ta sekcja dotyczy tematu „Git”.
add("root_repo", ["{SB}/repo"], setup=SETUP_REPO, env=GIT_ENV)
add("root_repo", ["{SB}/repo/src"], setup=SETUP_REPO, env=GIT_ENV, id="root-subdir")
add("root_repo", ["{SB}/nogit"], dirs=["nogit"], env=GIT_ENV)
add("root_repo", [""], env=GIT_ENV)
add("root_repo", ["{SB}/nonexistent"], env=GIT_ENV)
DEFAULT_CFG = {"rozszerzenia": [".py", ".ts", ".txt"], "bez_rozszerzenia": [], "wykluczone_katalogi": ["node_modules"], "wykluczone_pliki": [], "max_bajtow": 800000, "max_wierszy": 20000}
for scope in ([], ["src"], ["*.py"], ["nope"]):
    add("files_list", ["{SB}/repo", DEFAULT_CFG, scope], setup=SETUP_REPO, env=GIT_ENV, id="files-list-%s" % ",".join(scope))
add("prepare_directory", ["{SB}/repo"], setup=SETUP_REPO, env=GIT_ENV, read=["repo/.git/danaco-debugowanie/README.md", "repo/.git/info/exclude"])
add("prepare_directory", ["{SB}/danaco-projects/proj/repo"], dirs=["danaco-projects/proj/repo/.git/info"], env=GIT_ENV, read=["danaco-projects/proj/debugowanie/README.md"], id="prepare-directory-project")
add("save_load", ["{SB}/repo", {"wersja": 2, "pliki": {"a": {"wynik": "ok", "ż": 1.0}}, "przebiegi": [{"od": "x"}]}], setup=SETUP_REPO[:1], env=GIT_ENV, read=["repo/.git/danaco-debugowanie/stan.json"])
add("append_histories", ["{SB}/repo", "wiersz  \n"], dirs=["repo/.git/danaco-debugowanie"], env=GIT_ENV, read=["repo/.git/danaco-debugowanie/historia.md"])
add("append_histories", ["{SB}/repo", "drugi"], dirs=["repo/.git/danaco-debugowanie"], files={"repo/.git/danaco-debugowanie/historia.md": "# stara\n"}, env=GIT_ENV, read=["repo/.git/danaco-debugowanie/historia.md"], id="append-existing")
add("prepare_tree", ["{SB}/repo"], setup=SETUP_REPO, env=GIT_ENV, dirs=["repo/.git/danaco-debugowanie"], id="tree-create")
add("prepare_tree", ["{SB}/repo"], setup=SETUP_REPO + ["cd repo && git worktree add -q -b debugowanie .git/danaco-debugowanie/drzewo HEAD"], env=GIT_ENV, id="tree-existing")
add("prepare_tree", ["{SB}/repo"], setup=SETUP_REPO + ["cd repo && git branch debugowanie"], env=GIT_ENV, dirs=["repo/.git/danaco-debugowanie"], id="tree-branch-exists")
add("prepare_tree", ["{SB}/emptyrepo"], setup=["mkdir emptyrepo && cd emptyrepo && git init -q -b main"], env=GIT_ENV, id="tree-no-commit")
add("prepare_tree", ["{SB}/repo"], setup=SETUP_REPO + ["cd repo && mkdir -p .git/danaco-debugowanie/drzewo && echo x > .git/danaco-debugowanie/drzewo/f"], env=GIT_ENV, id="tree-failure")
add("queue", ["{SB}/repo", ["src"]], setup=SETUP_REPO + ["cd repo && git worktree add -q -b debugowanie .git/danaco-debugowanie/drzewo HEAD"], env=GIT_ENV, id="queue-fresh")
state_known = {"wersja": 1, "pliki": {"a.py": {"hash": "0" * 40, "wynik": "ok"}, "late.py": {"hash": "x", "wynik": "niepelny"}, "bad.py": {"hash": "x", "wynik": "blad"}}, "przebiegi": []}
add("queue", ["{SB}/repo", []], setup=SETUP_REPO, env=GIT_ENV, files={"repo/.git/danaco-debugowanie/stan.json": json.dumps(state_known)}, id="queue-known")

# Ta sekcja dotyczy tematu „Model: prompt, zdarzenia, pokrycie”.
add("prompt_file", ["a.py", 10, "", None])
add("prompt_file", ["a.py", 10, "uwagi dla debugera", [[1, 3], [7, 10]]])
add("prompt_file", ["b/c.py", 0, "u", []])
add("arguments", [False])
add("arguments", [True])
stream = "\n".join([json.dumps({"type": "assistant", "message": {"content": [{"type": "tool_use", "id": "t1", "name": "Read", "input": {"file_path": "a.py"}}, {"type": "tool_use", "id": "t2", "name": "Read", "input": {"file_path": "b.py"}}]}}),
                    json.dumps({"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": "t1", "content": "     1\tx\n     2\ty\n   foo\n     5→z"}, {"type": "tool_result", "tool_use_id": "t2", "content": "     1\tnie ten plik"}]}}),
                    json.dumps({"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": "t1", "content": [{"type": "text", "text": "     3\ta"}, {"type": "image"}, {"type": "text", "text": "     4\tb"}]}]}}),
                    "nie json", "{zły", json.dumps({"type": "assistant", "message": "str"}), json.dumps({"type": "result", "result": '{"usterki": [{"wiersz": 2, "opis": "o"}], "podsumowanie": "p"}'})]) + "\n"
add("run_events", [stream])
add("run_events", [""])
add("coverage", [json.loads(json.dumps([json.loads(l) for l in stream.splitlines() if l.startswith("{") and l.count("{") and "zły" not in l and not l.startswith('{"type": "assistant", "message": "str"')])), "{SB}", "a.py", 4], dirs=[], id="coverage-4")
add("coverage", [[json.loads(l) for l in stream.splitlines() if l.startswith('{"type": "assistant", "message": {')][:1], "{SB}", "a.py", 10])
add("coverage", [[], "{SB}", "a.py", 0])
add("coverage", [[{"message": "str"}], "{SB}", "a.py", 5], id="coverage-bad-message")
add("missing", [[], 0])
add("missing", [[1, 2, 5], 6])
add("missing", [[1, 2, 3], 3])
add("missing", [[2], 3])
add("missing", [[], 4])
add("agent_answer", [[{"type": "x"}, {"type": "result", "result": 'tekst {"usterki": []} koniec'}]])
add("agent_answer", [[{"type": "result", "result": "bez json"}]])
add("agent_answer", [[{"type": "result", "result": '{"usterki": [1]}'}, {"type": "result", "result": "bez json"}]])
add("agent_answer", [[]])
add("agent_answer", [[{"type": "result"}]])

# Ta sekcja dotyczy tematu „Zatwierdzanie poprawek”.
repo_tree = SETUP_REPO + ["cd repo && git worktree add -q -b debugowanie .git/danaco-debugowanie/drzewo HEAD"]
mod = ["cd repo/.git/danaco-debugowanie/drzewo && printf 'x = 2\\n' > bad.py && printf 'nowy\\n' > extra.py && printf 'y\\n' >> a.py"]
add("approve", ["{SB}/repo", "bad.py", [{"wiersz": 1, "opis": "błąd " * 80, "poprawka": "popr " * 80}, {"wiersz": 2, "opis": "drugi"}], None], setup=repo_tree + mod, env=GIT_ENV, id="approve-modified")
add("approve", ["{SB}/repo", "late.py", [], None], setup=repo_tree + mod, env=GIT_ENV, id="approve-others")
add("approve", ["{SB}/repo", "new.py", [{"opis": "o"}], "HASH"], setup=repo_tree + ["cd repo/.git/danaco-debugowanie/drzewo && printf 'n\\n' > new.py"], env=GIT_ENV, id="approve-unchanged-untracked")
add("approve", ["{SB}/repo", "x.py", [], None], setup=repo_tree, env=GIT_ENV, id="approve-nothing")

# Ta sekcja dotyczy tematu „Skrzynka”.
add("mailbox_append", ["{SB}/store", "s1", "wiersz", None], read=["store/nadzor/debug-s1.json"])
add("mailbox_append", ["{SB}/store", "s1", "wiersz", "zgłoszenie commitu"], read=["store/nadzor/debug-s1.json"])
add("mailbox_append", ["{SB}/store", "s1", "drugi", "drugie"], files={"store/nadzor/debug-s1.json": json.dumps({"wersja": 1, "wpisy": [{"czas": 1.0, "tekst": "stary", "pokazany": True}], "zgloszenia": [{"id": "z", "czas": 1.0, "tekst": "t", "status": "czeka"}], "pytania": [], "uwagi": []})},
    read=["store/nadzor/debug-s1.json"], id="mailbox-existing")
add("text_reports", ["{SB}/repo", {"commit": "abc1234", "plik": "bad.py", "opis": "błąd", "poprawka": "popr"}], env=GIT_ENV)
add("text_reports", ["{SB}/repo", {"commit": "abc1234", "plik": "bad.py", "opis": "błąd", "poprawka": ""}], env=GIT_ENV, id="text-reports-nofix")
box = {"wersja": 1, "transkrypt": "", "cwd": "", "offsety": {}, "cykl": 0, "ostatni_cykl": 0.0, "epoka": 0, "zdarzenia": [], "uwagi": [], "blokady": [], "pytania": [{"id": "p1", "klucz": "k", "czas": 1.0, "tekst": "pytanie", "odpowiedz": "odpowiedź", "pokazana": False}],
       "wpisy": [{"czas": 1.0, "tekst": "wiersz", "pokazany": False}], "wskazowki": [], "ocena": "", "bledy": 0, "ostatnia_zmiana": 0.0, "od": 0.0, "pierwszy": True, "wyciszone": [], "przeglady": {},
       "zgloszenia": [{"id": "z1", "czas": 1.0, "tekst": "zgłoszenie 1", "status": "czeka"}, {"id": "z2", "czas": 1.0, "tekst": "zgłoszenie 2", "status": "dostarczone"}], "biezacy": "a.py", "w_kolejce": 3}
add("at_tool", [{}, "s1", "{SB}/store"], files={"store/nadzor/debug-s1.json": json.dumps(box)}, read=["store/nadzor/debug-s1.json"])
add("at_tool", [{}, "s1", "{SB}/store"], read=["store/nadzor/debug-s1.json"], id="at-tool-nobox")
quiet = dict(box, pytania=[], wpisy=[{"czas": 1.0, "tekst": "x", "pokazany": True}], zgloszenia=[])
add("at_tool", [{}, "s1", "{SB}/store"], files={"store/nadzor/debug-s1.json": json.dumps(quiet)}, read=["store/nadzor/debug-s1.json"], id="at-tool-quiet")
add("enable", ["{SB}/store", "s1"], files={"store/nadzor/debug-s1.json": json.dumps(box)}, read=["store/nadzor/debug-s1.json"])
settings = {"model": "claude-opus-4-8", "model_nazwa": "opus-4-8", "wlaczony": True, "zakres": ["src"], "uwagi": "u", "repo": "{SB}/repo"}
add("summary", ["{SB}/store", "s1", settings], setup=SETUP_REPO[:1], env=GIT_ENV, files={"store/nadzor/debug-s1.json": json.dumps(box)}, read=["store/nadzor/debug-s1.json"], id="summary-with-repo")
add("summary", ["{SB}/store", "s1", {}], files={"store/nadzor/debug-s1.json": json.dumps(box)}, read=["store/nadzor/debug-s1.json"], id="summary-no-repo")
add("state_summary", [None, box, settings])
add("state_summary", ["{SB}/repo", box, settings], setup=SETUP_REPO[:1], env=GIT_ENV, files={"repo/.git/danaco-debugowanie/stan.json": json.dumps({"pliki": {"a": {"wynik": "poprawiony"}, "b": {"wynik": "ok"}}, "przebiegi": []})}, id="state-summary-repo")
add("state_summary", [None, {}, {}], id="state-summary-never")
add("prompt_questions", [None, box, settings, {"tekst": "Jak?"}])
add("prompt_questions", ["{SB}/repo", box, settings, {"tekst": "Jak?"}], setup=SETUP_REPO[:1], env=GIT_ENV, files={"repo/.git/danaco-debugowanie/historia.md": "x"}, id="prompt-questions-history")

# Ta sekcja dotyczy tematu „Odpowiedź na pytanie”.
qbox = dict(box, pytania=[{"id": "p9", "klucz": "k", "czas": 1.0, "tekst": "Jak idzie?", "odpowiedz": None, "pokazana": False}])
for body, name in [('printf \'%s\' \'{"odpowiedz": " dobrze "}\'', "json"), ("echo zwykły tekst", "text"), ("printf '%s' '{\"result\": \"z koperty\"}'", "envelope"), ("exit 3", "exit"), ("sleep 5", "timeout"), ("true", "empty")]:
    add("answer_question", ["{SB}/store", "s1", None, {"model": "mm", "wlaczony": True}, {"czas_pytania_s": 1}, {"id": "p9", "tekst": "Jak?"}], env={"DANACO_DEBUG_PROGRAM": "{SB}/qprog.sh"},
        files={"qprog.sh": "#!/bin/sh\ncat >/dev/null\n" + body + "\n", "store/nadzor/debug-s1.json": json.dumps(qbox)}, executable=["qprog.sh"], read=["store/nadzor/debug-s1.json"], id="answer-" + name)

# Ta sekcja dotyczy tematu „Przebieg pliku i pętla”.
env_prog = GIT_ENV | {"DANACO_DEBUG_PROGRAM": "{SB}/prog.py", "DANACO_DEBUG_CONFIG": "{SB}/d.json"}
pfiles = dict(FILES_PROG)
pfiles["d.json"] = config_file()
tree_setup = repo_tree
for rel, cover in [("bad.py", "full"), ("a.py", "full"), ("a.py", "partial"), ("empty.py", "full")]:
    env_here = dict(env_prog, COVER_MODE=cover)
    extra = ["cd repo && printf '' > empty.py && " + G + " add -A && " + G + " commit -q -m third", "cd repo/.git/danaco-debugowanie/drzewo && " + G + " merge -q --no-edit main >/dev/null 2>&1 || true"] if rel == "empty.py" else []
    add("process_file", [{"model": "mm", "uwagi": "ważne"}, {"proby_pliku": 2, "czas_pliku_s": 20, "galaz": "debugowanie", "autor": "Danaco Agent", "email": "support@danaco-group.pl", "miejsca": {}}, "{SB}/repo", rel],
        setup=tree_setup + extra, env=env_here, files=pfiles, executable=["prog.py"], id="process-%s-%s" % (rel, cover))
add("process_file", [{"model": "mm"}, {"proby_pliku": 2, "czas_pliku_s": 20, "galaz": "debugowanie", "autor": "Danaco Agent", "email": "support@danaco-group.pl", "miejsca": {}}, "{SB}/repo", "u1.py"],
    setup=tree_setup, env=env_prog, files=pfiles, executable=["prog.py"], id="process-untracked")
add("process_file", [{"model": "mm"}, {"proby_pliku": 2, "czas_pliku_s": 20, "galaz": "debugowanie", "autor": "Danaco Agent", "email": "support@danaco-group.pl", "miejsca": {}}, "{SB}/repo", "a.py"],
    setup=tree_setup, env=GIT_ENV | {"DANACO_DEBUG_PROGRAM": "{SB}/fail.sh"}, files={"fail.sh": "#!/bin/sh\ncat >/dev/null\necho boom >&2\nexit 4\n"}, executable=["fail.sh"], id="process-exit")
add("finish", [{"katalog": "{SB}/store", "state": {"debug": {"wlaczony": True, "model": "m"}}}, "s1", "powód"], read=["state-saves.jsonl"])
add("finish", [{"katalog": "{SB}/store", "state": {}}, "s1", "powód"], id="finish-no-debug")
state_on = {"debug": {"wlaczony": True, "model": "mm", "model_nazwa": "opus-4-8", "repo": "{SB}/repo", "zakres": [], "uwagi": ""}}
add("loop", [{"cwd": "{SB}/repo"}, None, {"katalog": "{SB}/store", "state": state_on}, "s1"], setup=SETUP_REPO, env=env_prog, files=pfiles, executable=["prog.py"], dirs=["store"],
    read=["state-saves.jsonl", "store/nadzor/debug-s1.json", "repo/.git/danaco-debugowanie/stan.json", "repo/.git/danaco-debugowanie/historia.md"], id="loop-full")
add("loop", [{"cwd": "{SB}/repo"}, None, {"katalog": "{SB}/store", "state": dict(state_on, debug=dict(state_on["debug"], wlaczony=False))}, "s1"], setup=SETUP_REPO, env=env_prog, files=pfiles, executable=["prog.py"], dirs=["store"],
    read=["state-saves.jsonl", "store/nadzor/debug-s1.json"], id="loop-disabled")
add("loop", [{"cwd": "{SB}/nogit"}, None, {"katalog": "{SB}/store", "state": {"debug": {"wlaczony": True, "model": "mm", "zakres": []}}}, "s1"], dirs=["nogit", "store"], env=env_prog, files=pfiles,
    read=["state-saves.jsonl", "store/nadzor/debug-s1.json"], id="loop-not-git")
add("loop", [{"cwd": "{SB}/emptyrepo"}, None, {"katalog": "{SB}/store", "state": {"debug": {"wlaczony": True, "model": "mm", "zakres": []}}}, "s1"], setup=["mkdir emptyrepo && cd emptyrepo && git init -q -b main"], dirs=["store"],
    env=env_prog, files=pfiles, read=["state-saves.jsonl", "store/nadzor/debug-s1.json"], id="loop-no-commit")
add("loop", [{"cwd": "{SB}/repo"}, 999999, {"katalog": "{SB}/store", "state": state_on}, "s1"], setup=SETUP_REPO, env=env_prog, files=pfiles, executable=["prog.py"], dirs=["store"],
    read=["state-saves.jsonl", "store/nadzor/debug-s1.json"], id="loop-client-gone")
add("loop", [{"cwd": "{SB}/repo"}, None, {"katalog": "{SB}/store", "state": state_on}, "s1"], setup=SETUP_REPO, env=GIT_ENV | {"DANACO_DEBUG_PROGRAM": "{SB}/fail.sh", "DANACO_DEBUG_CONFIG": "{SB}/d.json"},
    files={"fail.sh": "#!/bin/sh\ncat >/dev/null\nexit 4\n", "d.json": config_file(ponowienie_po_bledzie_s=1)}, executable=["fail.sh"], dirs=["store"], read=["state-saves.jsonl", "store/nadzor/debug-s1.json"], id="loop-failures")

with open("cases-debugger.json", "w", encoding="utf-8") as f:
    json.dump(cases, f, ensure_ascii=False)
print(len(cases))
