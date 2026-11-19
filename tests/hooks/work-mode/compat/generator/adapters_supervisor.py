# (c) 2026 Danaco Official. All rights reserved.
# Danaco Code
# Version: 1.1.0
#
# Adaptery modułu supervisor: wywołania funkcji pierwowzoru dla nagrywania wyników.

import json, os, pwd, types
import gateway_runner as GR
import supervisor as SUP

MODULE = "supervisor"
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


SUP.time = FakeTime()
SUP.secrets = types.SimpleNamespace(token_hex=lambda n: "a1" * n)


def marker_result(scope, config):
    path = os.environ.get("STUB_MARKER")
    if not path or not os.path.exists(path):
        return None
    with open(path, encoding="utf-8") as f:
        return json.load(f).get(scope)


GR.marker_result = marker_result
GR.current_account = lambda: pwd.getpwuid(os.geteuid()).pw_name


class Store:
    def __init__(self, katalog, state=None):
        self.katalog = katalog
        self._state = state or {}

    def load(self, session):
        return self._state


def store(spec):
    return Store(spec["katalog"], spec.get("state"))


def reset():
    SUP.time = FakeTime()


logs = []


def run_loop(M, a):
    del logs[:]
    code = M.loop(a[0], a[1], store(a[2]), a[3], lambda text: logs.append(text))
    return [code, list(logs)]


def wrap(fn):
    def run(M, a, c, sb):
        reset()
        return fn(M, a, c, sb)
    return run


ADAPTERS = {
    "configuration": wrap(lambda M, a, c, sb: M.configuration()),
    "hook_limit": wrap(lambda M, a, c, sb: M.hook_limit_prompt_s(*a)),
    "waiting": wrap(lambda M, a, c, sb: M.waiting_time_on_answer(*a)),
    "process": wrap(lambda M, a, c, sb: M.process_supervisor()),
    "parse_argument": wrap(lambda M, a, c, sb: M.parse_argument(*a)),
    "settings_description": wrap(lambda M, a, c, sb: M.settings_description(*a)),
    "guidelines": wrap(lambda M, a, c, sb: M.guidelines_supervision(*a)),
    "empty_mailbox": wrap(lambda M, a, c, sb: M.empty_mailbox()),
    "load": wrap(lambda M, a, c, sb: M.load(store(a[0]), a[1])),
    "report_file": wrap(lambda M, a, c, sb: M.report_file(a[0], store(a[1]))),
    "append_report": wrap(lambda M, a, c, sb: M.append_report(a[0], store(a[1]), a[2])),
    "entry": wrap(lambda M, a, c, sb: M.entry_danaco_official(a[0], a[1], store(a[2]), a[3])),
    "write_event": wrap(lambda M, a, c, sb: M.write_event(*a)),
    "tests": wrap(lambda M, a, c, sb: M.tests_with_commands(*a)),
    "words": wrap(lambda M, a, c, sb: M.words_orders(*a)),
    "similarity": wrap(lambda M, a, c, sb: M.podobienstwo(*a)),
    "error_text": wrap(lambda M, a, c, sb: M.error_with_text(*a)),
    "classify": wrap(lambda M, a, c, sb: M.klasyfikuj(*a)),
    "transcripts": wrap(lambda M, a, c, sb: M.transcripts_files(*a)),
    "review_file": wrap(lambda M, a, c, sb: M.review_file(*a)),
    "collect": wrap(lambda M, a, c, sb: M.collect_increment(*a)),
    "indicators": wrap(lambda M, a, c, sb: M.wskazniki(*a)),
    "repeat_after": wrap(lambda M, a, c, sb: M.repeat_after(*a)),
    "template": wrap(lambda M, a, c, sb: M.template_remarks(*a)),
    "open_issue": wrap(lambda M, a, c, sb: M.open_issue(*a)),
    "clean_signature": wrap(lambda M, a, c, sb: M.clean_signature(*a)),
    "text_for_agent": wrap(lambda M, a, c, sb: M.text_for_agent(*a)),
    "texts_with_result": wrap(lambda M, a, c, sb: sorted(M.texts_with_result(*a))),
    "signed": wrap(lambda M, a, c, sb: M.podpisana(*a)),
    "remember_review": wrap(lambda M, a, c, sb: M.remember_review(*a)),
    "new_remark": wrap(lambda M, a, c, sb: M.new_remark(*a)),
    "settle": wrap(lambda M, a, c, sb: M.rozlicz_dostarczone(a[0], a[1], store(a[2]), a[3], a[4], a[5], a[6])),
    "apply_evaluation": wrap(lambda M, a, c, sb: M.apply_evaluation(a[0], a[1], store(a[2]), a[3], a[4], a[5], a[6], *a[7:])),
    "block": wrap(lambda M, a, c, sb: M.zablokuj(a[0], a[1], store(a[2]), a[3])),
    "is_locked": wrap(lambda M, a, c, sb: M.is_locked(*a)),
    "header": wrap(lambda M, a, c, sb: M.supervision_header(*a)),
    "text_remarks": wrap(lambda M, a, c, sb: M.text_remarks_for_agent(*a)),
    "at_tool": wrap(lambda M, a, c, sb: M.at_tool(a[0], a[1], store(a[2]), a[3])),
    "at_prompt": wrap(lambda M, a, c, sb: M.at_prompt(a[0], a[1], store(a[2]))),
    "deliver": wrap(lambda M, a, c, sb: M.dostarcz(a[0], a[1], store(a[2]), a[3])),
    "answers": wrap(lambda M, a, c, sb: M.answers_with_data(*a)),
    "rows": wrap(lambda M, a, c, sb: M.rows_for_danaco_official(*a)),
    "enable": wrap(lambda M, a, c, sb: M.enable(store(a[0]), a[1], a[2])),
    "ask": wrap(lambda M, a, c, sb: M.ask_question(store(a[0]), a[1], a[2])),
    "wait": wrap(lambda M, a, c, sb: M.wait_on_answer(store(a[0]), a[1], a[2], a[3])),
    "summary": wrap(lambda M, a, c, sb: M.podsumowanie(store(a[0]), a[1], a[2])),
    "call_model": wrap(lambda M, a, c, sb: M.call_model(*a)),
    "transcript_path": wrap(lambda M, a, c, sb: M.transcript_path_for_model(*a)),
    "prompt_review": wrap(lambda M, a, c, sb: M.prompt_review(*a)),
    "prompt_questions": wrap(lambda M, a, c, sb: M.prompt_questions(*a)),
    "one_rotation": wrap(lambda M, a, c, sb: M.one_rotation(a[0], a[1], store(a[2]), a[3], *a[4:])),
    "loop": wrap(lambda M, a, c, sb: run_loop(M, a)),
}
