# Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
# (c) 2026 Danaco Official. All rights reserved.
# Danaco Code
# Version: 1.1.0
#
# Sterownik nagrywania: wykonuje przypadki z pliku JSON na modułach pierwowzoru i zapisuje wyniki.

import json, os, sys, shutil, subprocess, types, importlib

sys.dont_write_bytecode = True
SCRIPTS = os.environ.get("SCRIPTS_DIRECTORY", "/danaco-nexus/danaco-config/danaco-server-config/hooks/work-mode/scripts")
sys.path.insert(0, SCRIPTS)

commands = types.ModuleType("commands")
commands.modernize = lambda text: text
sys.modules["commands"] = commands

gateway_runner = types.ModuleType("gateway_runner")


class _Completed:
    def __init__(self, returncode, stdout, stderr):
        self.returncode, self.stdout, self.stderr = returncode, stdout, stderr
        self.origin, self.scope, self.profile = None, None, None


def _stub_run(profile, model, prompt, timeout, config, **kwargs):
    path = os.environ.get("STUB_GATEWAY")
    if not path:
        raise RuntimeError("stub: no STUB_GATEWAY")
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    if data.get("raise"):
        raise RuntimeError(data["raise"])
    with open(path + ".calls", "a", encoding="utf-8") as f:
        f.write(json.dumps({"profile": profile, "model": model, "prompt": prompt, "timeout": timeout, "kwargs": kwargs}, ensure_ascii=False) + "\n")
    completed = _Completed(data["returncode"], data["stdout"], data["stderr"])
    completed.origin = data.get("origin")
    return completed


gateway_runner.run = _stub_run
import importlib.util as _iu
_spec = _iu.spec_from_file_location("real_gateway_runner", SCRIPTS + "/gateway_runner.py")
_real = _iu.module_from_spec(_spec)
_spec.loader.exec_module(_real)
gateway_runner.result_envelope = _real.result_envelope
sys.modules["gateway_runner"] = gateway_runner


def jsonable(value):
    if isinstance(value, tuple):
        return [jsonable(v) for v in value]
    if isinstance(value, list):
        return [jsonable(v) for v in value]
    if isinstance(value, dict):
        return {str(k): jsonable(v) for k, v in value.items()}
    if isinstance(value, (set, frozenset)):
        return sorted(jsonable(v) for v in value)
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    return repr(value)


def substitute(value, sandbox):
    if isinstance(value, str):
        return value.replace("{SB}", sandbox)
    if isinstance(value, list):
        return [substitute(v, sandbox) for v in value]
    if isinstance(value, dict):
        return {substitute(k, sandbox): substitute(v, sandbox) for k, v in value.items()}
    return value


def main():
    keep_port = os.environ.get("FAKEGW_PORT")
    module_name, cases_path, out_path, root = sys.argv[1:5]
    adapters = importlib.import_module("adapters_" + module_name)
    module = importlib.import_module(adapters.MODULE)
    code = os.environ.get("CMP_CODE")
    if code:
        for name in ("evidence", "cost", "supervisor"):
            patched = sys.modules.get(name)
            if patched is not None and hasattr(patched, "CODE_DIRECTORY"):
                patched.CODE_DIRECTORY = code
            if patched is not None and hasattr(patched, "SCRIPTS"):
                patched.SCRIPTS = code + "/scripts"
    with open(cases_path, encoding="utf-8") as f:
        cases = json.load(f)
    results = []
    for index, case in enumerate(cases):
        sandbox = os.path.join(root, str(index))
        shutil.rmtree(sandbox, ignore_errors=True)
        os.makedirs(sandbox)
        case = substitute(case, sandbox)
        for relative in case.get("dirs", []):
            os.makedirs(os.path.join(sandbox, relative), exist_ok=True)
        for relative, content in case.get("files", {}).items():
            target = os.path.join(sandbox, relative)
            os.makedirs(os.path.dirname(target), exist_ok=True)
            if isinstance(content, dict) and "bytes_hex" in content:
                with open(target, "wb") as f:
                    f.write(bytes.fromhex(content["bytes_hex"]))
            else:
                with open(target, "w", encoding="utf-8", newline="") as f:
                    f.write(content)
            if relative in case.get("executable", []):
                os.chmod(target, 0o755)
        env = {"PATH": "/usr/bin:/bin", "HOME": os.path.join(sandbox, "home"), "TZ": "UTC", "LANG": "C.UTF-8"}
        if keep_port:
            env["FAKEGW_PORT"] = keep_port
        env.update(case.get("env", {}))
        os.environ.clear()
        os.environ.update(env)
        for command in case.get("setup", []):
            subprocess.run(["bash", "-c", command], cwd=sandbox, env=env, check=True, capture_output=True)
        args = case.get("args", [])
        entry = {"id": case.get("id", index)}
        try:
            adapter = adapters.ADAPTERS[case["fn"]]
            entry["ret"] = jsonable(adapter(module, args, case, sandbox))
        except SystemExit as exc:
            entry["exit"] = exc.code
        except Exception as exc:  # noqa: BLE001
            entry["error"] = type(exc).__name__
            entry["message"] = str(exc)
        entry["args"] = jsonable(args)
        after = {}
        for relative in case.get("read", []):
            target = os.path.join(sandbox, relative)
            if os.path.exists(target):
                with open(target, encoding="utf-8", errors="replace") as f:
                    after[relative] = f.read()
        if after:
            entry["files_after"] = after
        calls = os.path.join(sandbox, "stub.json.calls")
        if os.path.exists(calls):
            with open(calls, encoding="utf-8") as f:
                entry["gateway_calls"] = [json.loads(line) for line in f if line.strip()]
        results.append(entry)
    text = json.dumps(results, ensure_ascii=False)
    text = text.replace(root, "<ROOT>")
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(text)


main()
