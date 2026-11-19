# Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
# (c) 2026 Danaco Official. All rights reserved.
# Danaco Code
# Version: 1.1.0
#
# Adaptery modułu evidence: wywołania funkcji pierwowzoru dla nagrywania wyników.

import types

MODULE = "evidence"


def guard_for(case):
    if not case.get("guard"):
        return None
    return lambda command: "zakazane" if "rm" in command else None


def store(path):
    return types.SimpleNamespace(katalog=path)


def check_points(E, a, case, sb):
    wyniki, answer = E.check_points(store(a[0]), a[1], a[2], a[3], a[4], guard_for(case))
    return {"wyniki": {str(k): v for k, v in wyniki.items()}, "answer": answer}


ADAPTERS = {
    "configuration": lambda E, a, c, sb: E.configuration(),
    "with_evidence": lambda E, a, c, sb: E.with_evidence(*a),
    "parse_argument": lambda E, a, c, sb: E.parse_argument(*a),
    "model_verifier": lambda E, a, c, sb: E.model_verifier(*a),
    "parse_plan": lambda E, a, c, sb: E.parse_plan(*a),
    "check_plan": lambda E, a, c, sb: E.check_plan(*a),
    "directories": lambda E, a, c, sb: E.directories_session_about_id(*a),
    "plan_path": lambda E, a, c, sb: E.plan_path(*a),
    "load_plan_file": lambda E, a, c, sb: E.load_plan_file(*a),
    "initialize": lambda E, a, c, sb: E.zainicjuj(*a),
    "accept": lambda E, a, c, sb: E.accept(*a),
    "reject": lambda E, a, c, sb: E.reject(*a),
    "parse_scope": lambda E, a, c, sb: E.parse_scope(*a),
    "retry": lambda E, a, c, sb: E.ponow_weryfikacje(*a),
    "return_failures": lambda E, a, c, sb: E.return_failures_verifier(*a),
    "prompt_plan": lambda E, a, c, sb: E.prompt_plan_evaluations(*a),
    "process_eval": lambda E, a, c, sb: E.process_evaluation_plan(*a),
    "prelim": lambda E, a, c, sb: E.check_preliminary_plan(*a),
    "evaluate_plan": lambda E, a, c, sb: E.evaluate_plan(*a),
    "finish": lambda E, a, c, sb: E.finish(*a),
    "table": lambda E, a, c, sb: E.table(*a),
    "everything_finished": lambda E, a, c, sb: E.everything_finished(*a),
    "active": lambda E, a, c, sb: E.aktywny(*a),
    "find": lambda E, a, c, sb: E.find(*a),
    "steps_browser": lambda E, a, c, sb: E.steps_browser(*a),
    "run_evidence": lambda E, a, c, sb: E.run_evidence(a[0], a[1], a[2], guard_for(c)),
    "prompt_verifier": lambda E, a, c, sb: E.prompt_verifier(a[0], a[1], {int(k): v for k, v in a[2].items()}, a[3]),
    "extract_json": lambda E, a, c, sb: E._wyciagnij_json(*a),
    "call_verifier": lambda E, a, c, sb: E.call_verifier(*a),
    "apply_verdicts": lambda E, a, c, sb: E.apply_verdicts(*a),
    "reason_rejections": lambda E, a, c, sb: E.reason_rejections(*a),
    "refresh": lambda E, a, c, sb: E.refresh_explanations(*a),
    "points_to_check": lambda E, a, c, sb: E.do_sprawdzenia(*a),
    "waits": lambda E, a, c, sb: E.waits_on_danaco_official(*a),
    "check_points": check_points,
    "results_directory": lambda E, a, c, sb: E.results_directory(store(a[0]), a[1]),
}
