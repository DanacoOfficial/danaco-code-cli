# (c) 2026 Danaco Official. All rights reserved.
# Danaco Code
# Version: 1.1.0
#
# Adaptery modułu debugger: wywołania funkcji pierwowzoru dla nagrywania wyników.

import contextlib, json, os, types
import supervisor as SUP
import debugger as DBG

MODULE = "debugger"
T0 = 1763460000.25


class FakeTime:
    def __init__(self):
        self.ticks = 0

    def time(self):
        return T0

    def monotonic(self):
        self.ticks += 1
        return self.ticks * 0.3

    def sleep(self, seconds):
        return None


def patch():
    fake = FakeTime()
    SUP.time = fake
    DBG.time = fake
    token = types.SimpleNamespace(token_hex=lambda n: "a1" * n)
    SUP.secrets = token
    DBG.secrets = token


class StateStore:
    def __init__(self, katalog, state, sandbox):
        self.katalog = katalog
        self._state = state
        self._saves = os.path.join(sandbox, "state-saves.jsonl")

    def load(self, session):
        return self._state

    @contextlib.contextmanager
    def lock(self):
        yield

    def save(self, state, entry=None):
        with open(self._saves, "a", encoding="utf-8") as f:
            f.write(json.dumps({"state": state, "entry": entry}, ensure_ascii=False, sort_keys=True) + "\n")


def store(spec, sandbox):
    return StateStore(spec["katalog"], spec.get("state") or {}, sandbox)


def project(root, config=None):
    return DBG.Project(root, config if config is not None else DBG.configuration())


def wrap(fn):
    def run(M, a, c, sb):
        patch()
        return fn(M, a, c, sb)
    return run


def project_method(name):
    def run(M, a, c, sb):
        patch()
        p = project(a[0], a[1] if len(a) > 1 and a[1] else None)
        return getattr(p, name)(*a[2:])
    return run


def prepare_dir(M, a, c, sb):
    patch()
    p = project(a[0])
    p.prepare_directory()
    return {"directory": p.katalog, "exists": os.path.isdir(p.katalog)}


def save_load(M, a, c, sb):
    patch()
    p = project(a[0])
    os.makedirs(p.katalog, exist_ok=True)
    before = p.load()
    p.save(a[1])
    return {"before": before, "after": p.load()}


ADAPTERS = {
    "configuration": wrap(lambda M, a, c, sb: M.configuration()),
    "parse_argument": wrap(lambda M, a, c, sb: M.parse_argument(*a)),
    "settings_description": wrap(lambda M, a, c, sb: M.settings_description(*a)),
    "root_repo": wrap(lambda M, a, c, sb: M.root_repo(*a)),
    "directory": wrap(lambda M, a, c, sb: M.directory_debugging(*a)),
    "exclusion": wrap(lambda M, a, c, sb: M.uzupelnij_wykluczenia(*a)),
    "code_file": wrap(lambda M, a, c, sb: M.code_file(*a)),
    "reasonable": wrap(lambda M, a, c, sb: M.tekstowy_i_rozsadny(*a)),
    "in_scope": wrap(lambda M, a, c, sb: M.in_scope(*a)),
    "files_list": wrap(lambda M, a, c, sb: M.files_list(*a)),
    "file_hash": wrap(lambda M, a, c, sb: M.file_hash(*a)),
    "prepare_directory": prepare_dir,
    "save_load": save_load,
    "append_histories": wrap(lambda M, a, c, sb: project(a[0]).append_histories(a[1])),
    "prepare_tree": wrap(lambda M, a, c, sb: project(a[0]).prepare_tree()),
    "queue": wrap(lambda M, a, c, sb: project(a[0]).queue(a[1])),
    "prompt_file": wrap(lambda M, a, c, sb: M.prompt_file(a[0], a[1], a[2], [tuple(x) for x in a[3]] if a[3] is not None else None)),
    "arguments": wrap(lambda M, a, c, sb: M.debugger_arguments(*a)),
    "run_events": wrap(lambda M, a, c, sb: M.run_events(*a)),
    "coverage": wrap(lambda M, a, c, sb: sorted(M.coverage(*a))),
    "missing": wrap(lambda M, a, c, sb: M.brakujace_zakresy(set(a[0]), a[1])),
    "agent_answer": wrap(lambda M, a, c, sb: M.agent_answer(*a)),
    "approve": wrap(lambda M, a, c, sb: M.approve_changes(project(a[0]), a[1], a[2], *a[3:])),
    "mailbox_append": wrap(lambda M, a, c, sb: M.mailbox_append(types.SimpleNamespace(katalog=a[0]), a[1], a[2], *a[3:])),
    "text_reports": wrap(lambda M, a, c, sb: M.text_reports(project(a[0]), a[1])),
    "at_tool": wrap(lambda M, a, c, sb: M.at_tool(a[0], a[1], types.SimpleNamespace(katalog=a[2]))),
    "enable": wrap(lambda M, a, c, sb: M.enable(types.SimpleNamespace(katalog=a[0]), a[1])),
    "summary": wrap(lambda M, a, c, sb: M.podsumowanie(types.SimpleNamespace(katalog=a[0]), a[1], a[2])),
    "state_summary": wrap(lambda M, a, c, sb: M.state_summary(project(a[0]) if a[0] else None, a[1], a[2])),
    "prompt_questions": wrap(lambda M, a, c, sb: M.prompt_questions(project(a[0]) if a[0] else None, a[1], a[2], a[3])),
    "answer_question": wrap(lambda M, a, c, sb: M.answer_on_question(types.SimpleNamespace(katalog=a[0]), a[1], project(a[2]) if a[2] else None, a[3], a[4], a[5])),
    "process_file": wrap(lambda M, a, c, sb: M.process_file(a[0], a[1], project(a[2]), a[3])),
    "finish": wrap(lambda M, a, c, sb: M.finish(store(a[0], sb), a[1], a[2])),
    "loop": wrap(lambda M, a, c, sb: [M.loop(a[0], a[1], store(a[2], sb), a[3], lambda text: None)]),
}
