# (c) 2026 Danaco Official. All rights reserved.
# Danaco Code
# Version: 1.1.0
#
# Adaptery modułu team: wywołania funkcji pierwowzoru dla nagrywania wyników.

import json, os, sys, time as real_time, types
import team as TEAM

MODULE = "team"
T0 = 1763460000.25


class FakeTime:
    def time(self):
        return T0

    def gmtime(self, *args):
        return real_time.gmtime(T0)

    def strftime(self, fmt, tm=None):
        return real_time.strftime(fmt, tm if tm is not None else real_time.gmtime(T0))

    def sleep(self, seconds):
        return None


def stub_agents(path, sandbox):
    with open(path, encoding="utf-8") as f:
        spec = json.load(f)
    calls = os.path.join(sandbox, "agents.calls")
    module = types.ModuleType("background_agents")

    def record(name, *args):
        with open(calls, "a", encoding="utf-8") as f:
            f.write(json.dumps([name, *args], ensure_ascii=False, default=str) + "\n")

    def session_agents(session):
        if spec.get("session_agents_error"):
            raise RuntimeError(spec["session_agents_error"])
        return spec.get("agents", [])

    def agent_cost(agent):
        return agent.get("_koszt", 0)

    def short_model(model):
        return spec.get("short", {}).get(str(model), str(model))

    def git(args, path):
        key = " ".join(args) + "@" + path
        if key not in spec.get("git", {}):
            raise RuntimeError("git: " + key)
        return spec["git"][key]

    def seconds(value):
        return float(value) if isinstance(value, (int, float)) else None

    def launch(session, role_arg, task, title, **kwargs):
        record("launch", session, role_arg, task, title, kwargs)
        if spec.get("launch_error"):
            raise RuntimeError(spec["launch_error"])
        return spec["launch"]

    def message(session, nr, text, sender):
        record("message", session, nr, text, sender)
        if str(nr) in spec.get("message_fail", []):
            raise RuntimeError("wiadomość odrzucona " + str(nr))
        return dict(spec.get("message_result", {}))

    def zatrzymaj(session, nr):
        record("zatrzymaj", session, nr)
        if nr in spec.get("stop_fail", []):
            raise RuntimeError("stop")

    def role_id(name):
        if name not in spec.get("roles", {}):
            raise KeyError(name)
        return spec["roles"][name]

    def preview_text(session, nr, lines):
        return "podgląd %s %s" % (nr, lines)

    for fn in (session_agents, agent_cost, short_model, git, seconds, launch, message, zatrzymaj, role_id, preview_text):
        setattr(module, fn.__name__, fn)
    return module


def prepare(case, sandbox):
    TEAM.time = FakeTime()
    TEAM.uuid = types.SimpleNamespace(uuid4=lambda: types.SimpleNamespace(hex="a1a1a1a1" * 4))
    wm = os.path.join(sandbox, "wm")
    TEAM.DIRECTORY_WM = wm
    TEAM.FILE_ROLES = os.path.join(wm, "roles.json")
    TEAM.SCHEMA = os.path.join(wm, "contracts", "work-orders.schema.json")
    spec = os.path.join(sandbox, "agents.json")
    if os.path.exists(spec):
        sys.modules["background_agents"] = stub_agents(spec, sandbox)
    else:
        sys.modules["background_agents"] = None


def wrap(fn):
    def run(M, a, c, sb):
        prepare(c, sb)
        return fn(M, a, c, sb)
    return run


ADAPTERS = {
    "default_budget": wrap(lambda M, a, c, sb: M.default_budget()),
    "roles_config": wrap(lambda M, a, c, sb: M.roles_config()),
    "parse": wrap(lambda M, a, c, sb: M.parse(*a)),
    "session_dir": wrap(lambda M, a, c, sb: M.session_dir(*a)),
    "team_file": wrap(lambda M, a, c, sb: M.team_file(*a)),
    "load": wrap(lambda M, a, c, sb: M.load(*a)),
    "save": wrap(lambda M, a, c, sb: M.save(*a)),
    "work_dir": wrap(lambda M, a, c, sb: M.work_dir(*a)),
    "instruction": wrap(lambda M, a, c, sb: M.instruction(*a)),
    "start": wrap(lambda M, a, c, sb: M.start(*a)),
    "refresh": wrap(lambda M, a, c, sb: M.refresh(*a)),
    "export_doc": wrap(lambda M, a, c, sb: M.export_doc(*a)),
    "export": wrap(lambda M, a, c, sb: M.export(*a)),
    "validate": wrap(lambda M, a, c, sb: M.validate(*a)),
    "costs": wrap(lambda M, a, c, sb: M.costs_by_role(*a)),
    "stop": wrap(lambda M, a, c, sb: M.stop(*a)),
    "view": wrap(lambda M, a, c, sb: M.view(*a)),
    "scope": wrap(lambda M, a, c, sb: M.write_scope_from_env()),
    "order_of": wrap(lambda M, a, c, sb: M.order_of(a[0], sys.modules["background_agents"])),
    "debugger_after_stage": wrap(lambda M, a, c, sb: M.debugger_after_stage(a[0], a[1], a[2], sys.modules["background_agents"])),
}
