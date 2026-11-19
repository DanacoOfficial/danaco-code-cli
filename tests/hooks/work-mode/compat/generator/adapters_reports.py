# (c) 2026 Danaco Official. All rights reserved.
# Danaco Code
# Version: 1.1.0
#
# Adaptery modułu reports: wywołania funkcji pierwowzoru dla nagrywania wyników.

import os, types
import gateway_accounts as GA
import gateway_runner
for name in ("accounts_snapshot", "rows_of_accounts", "ACCOUNT_STATE_NAMES", "GatewayError", "accounts_state", "gateway_view", "describe_error"):
    setattr(gateway_runner, name, getattr(GA, name))

MODULE = "reports"
NOW = 1_700_000_000.0


def setup_gateway(case, sandbox):
    spec = case.get("gateway")
    if spec is None:
        return
    index = os.path.basename(sandbox)
    os.environ[GA.BASE_URL_VARIABLE] = "http://127.0.0.1:%s/%s%s" % (os.environ["FAKEGW_PORT"], index, spec.get("base_suffix", ""))
    os.environ[GA.CREDENTIAL_VARIABLE] = "tok-test"
    if spec.get("wrong_host"):
        os.environ[GA.BASE_URL_VARIABLE] = "http://example.invalid:%s/%s" % (os.environ["FAKEGW_PORT"], index)
    if spec.get("no_credential"):
        del os.environ[GA.CREDENTIAL_VARIABLE]


def wrap(fn):
    def run(R, a, c, sb):
        setup_gateway(c, sb)
        return fn(R, a, c, sb)
    return run


def store(path):
    return types.SimpleNamespace(log=path)


def written_text(case, sandbox):
    if not case.get("written"):
        return None
    path = os.path.join(sandbox, "sess", case["written"])
    if not os.path.exists(path):
        return None
    with open(path, encoding="utf-8") as f:
        return f.read()


ADAPTERS = {
    "shorten": wrap(lambda R, a, c, sb: R._shorten(*a)),
    "usd": wrap(lambda R, a, c, sb: R._usd(*a)),
    "hours": wrap(lambda R, a, c, sb: R.hours_with_argument(*a)),
    "number_text": wrap(lambda R, a, c, sb: R.number_text(*a)),
    "percent": wrap(lambda R, a, c, sb: R._percent(*a)),
    "renewal": wrap(lambda R, a, c, sb: R._odnowienie(*a)),
    "usage_cost": wrap(lambda R, a, c, sb: R.usage_cost(*a)),
    "period_totals": wrap(lambda R, a, c, sb: R.period_totals(*a)),
    "period_note": wrap(lambda R, a, c, sb: R.period_note(*a)),
    "monthly_line": wrap(lambda R, a, c, sb: R.monthly_line(*a)),
    "accounts_row": wrap(lambda R, a, c, sb: R.accounts_row(*a)),
    "accounts_view": wrap(lambda R, a, c, sb: R.accounts_view(*a)),
    "cost_rows": wrap(lambda R, a, c, sb: R.cost_rows(*a)),
    "total": wrap(lambda R, a, c, sb: R.total(*a)),
    "cost_text": wrap(lambda R, a, c, sb: R.cost_text(*a)),
    "write_cost_report": wrap(lambda R, a, c, sb: [R.write_cost_report(*a), written_text(c, sb)]),
    "refusals": wrap(lambda R, a, c, sb: R.refusals(store(a[0]), a[1], a[2])),
    "last_action": wrap(lambda R, a, c, sb: R._ostatnia_czynnosc(*a)),
    "report_view": wrap(lambda R, a, c, sb: R.report_view(a[0], a[1], a[2], a[3], a[4], store(a[5]), a[6], *a[7:])),
    "sessions_hash": wrap(lambda R, a, c, sb: R.sessions_hash(*a)),
    "subagents": wrap(lambda R, a, c, sb: R.subagents_files(*a)),
    "background_agents": wrap(lambda R, a, c, sb: R.agents_files_in_background(*a)),
    "interventions": wrap(lambda R, a, c, sb: R._interventions_supervisor(*a)),
    "target": wrap(lambda R, a, c, sb: R._target(*a)),
    "git_stat": wrap(lambda R, a, c, sb: R._git_stat(*a)),
}
