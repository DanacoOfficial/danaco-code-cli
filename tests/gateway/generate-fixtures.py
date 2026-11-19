# (c) 2026 Danaco Official. All rights reserved.
# Danaco Code
# Version: 1.1.0
#
# Generator wzorców porównawczych: uruchamia funkcje oryginalnej bramy na ustalonych danych
# wejściowych i zapisuje wejścia z wynikami do pliku wyjściowego original-outputs.json.
# Użycie: python3 -I generate-fixtures.py <katalog-biblioteki-bramy> <plik-wyjściowy>

import ast
import json
import re
import sys

LIB = sys.argv[1]
OUT = sys.argv[2]
sys.path.insert(0, LIB)

import gateway_account_rotation as rot  # noqa: E402
import gateway_headers as hdr  # noqa: E402

with open(LIB + "/gateway_server.py", encoding="utf-8") as handle:
    source = handle.read()
scope = {"json": json, "re": re}
for node in ast.parse(source).body:
    if isinstance(node, ast.FunctionDef) and node.name in ("alias_request_model", "alias_response_pattern"):
        exec(compile(ast.Module([node], []), "gateway_server.py", "exec"), scope)

RL = "anthropic-ratelimit-unified-"
NOW = 1_800_000_000.0

exclusion_cases = []


def add_exclusion(status, headers, model, unknown_count=0, error_type="", error_message="", **kw):
    exclusion_cases.append({"status": status, "headers": headers, "now": NOW, "model": model,
                            "unknownCount": unknown_count, "errorType": error_type,
                            "errorMessage": error_message, "options": kw})


add_exclusion(401, {}, "claude-haiku-4-5")
add_exclusion(403, {}, "claude-sonnet-4-5", error_type="permission_error", error_message="Your organization does not have access")
add_exclusion(403, {}, "claude-sonnet-4-5", unknown_count=2, error_type="permission_error", error_message="model not allowed")
add_exclusion(403, {}, None, error_type="permission_error", error_message="model not allowed")
add_exclusion(401, {}, "-", error_type="authentication_error", error_message="invalid x-api-key")
add_exclusion(429, {"retry-after": "30"}, "claude-haiku-4-5")
add_exclusion(429, {"retry-after": "abc"}, "claude-haiku-4-5", unknown_count=3)
add_exclusion(429, {"retry-after": "Wed, 21 Oct 2037 07:28:00 GMT"}, "claude-haiku-4-5")
add_exclusion(429, {}, "claude-haiku-4-5")
add_exclusion(429, {}, "claude-haiku-4-5", unknown_count=10)
add_exclusion(429, {RL + "status": "rejected", RL + "reset": str(NOW + 5000), RL + "representative-claim": "five_hour"}, "claude-haiku-4-5")
add_exclusion(429, {RL + "status": "rejected", RL + "reset": str(NOW + 5000), RL + "representative-claim": "seven_day_overage_included"}, "claude-opus-4-1")
add_exclusion(429, {RL + "5h-status": "rejected", RL + "5h-reset": str(NOW + 100), RL + "5h-utilization": "1.0",
                    RL + "7d-status": "allowed", RL + "7d-reset": str(NOW + 99999), RL + "7d-utilization": "0.4"}, "claude-haiku-4-5")
add_exclusion(429, {RL + "5h-status": "rejected", RL + "5h-reset": str(NOW + 100),
                    RL + "7d-status": "rejected", RL + "7d-reset": str(NOW + 700)}, "claude-haiku-4-5")
add_exclusion(429, {RL + "opus-status": "rejected", RL + "opus-reset": str(NOW + 300), RL + "opus-utilization": "1"}, "claude-opus-4-1")
add_exclusion(429, {RL + "overage-status": "rejected", RL + "overage-reset": str(NOW + 300)}, "claude-opus-4-1")
add_exclusion(429, {RL + "status": "rejected", RL + "reset": str(NOW + 40)}, "claude-haiku-4-5")
add_exclusion(429, {RL + "reset": str(NOW + 40), "retry-after": "90"}, "claude-haiku-4-5")
add_exclusion(429, {"retry-after": str(40 * 86400)}, "claude-haiku-4-5")
add_exclusion(500, {"retry-after": "5"}, "claude-haiku-4-5")
add_exclusion(429, {"retry-after": "5"}, "claude-haiku-4-5", replace_codes=[429])
add_exclusion(429, {"retry-after": "-5"}, "claude-haiku-4-5")

exclusions = []
for c in exclusion_cases:
    kw = {k: v for k, v in c["options"].items()}
    e = rot.exclusion_for(c["status"], c["headers"], c["now"], c["model"], c["unknownCount"],
                          error_type=c["errorType"], error_message=c["errorMessage"],
                          **({"replace_codes": tuple(kw["replace_codes"])} if "replace_codes" in kw else {}))
    until = None if e.until == float("inf") else e.until
    exclusions.append({"input": c, "output": {"until": until, "infinite": e.until == float("inf"),
                                              "kind": e.kind, "model": e.model, "window": e.window, "reason": e.reason}})

rejection_cases = []
for status in (200, 400, 401, 403, 429, 500, 529, 503):
    for headers in ({}, {RL + "status": "rejected"}, {RL + "5h-status": "rejected"}, {RL + "status": "allowed"}):
        rejection_cases.append({"status": status, "headers": headers})
rejections = [{"input": c, "output": rot.provider_rejection(c["status"], c["headers"])} for c in rejection_cases]
rejections.append({"input": {"status": 418, "headers": {}, "codes": [418]},
                   "output": rot.provider_rejection(418, {}, (418,))})

reason_cases = [{}, {RL + "status": "rejected", RL + "representative-claim": "five_hour", "retry-after": "9"},
                {RL + "5h-status": "rejected", RL + "7d-status": "allowed", RL + "x-reason": "why"}]
reasons = [{"input": h, "output": rot.rejection_reason(h)} for h in reason_cases]

bodies = [
    {"model": "claude-haiku-4-5", "max_tokens": 10, "thinking": {"type": "enabled", "budget_tokens": 5}, "stream": True,
     "tools": [{"name": "a"}, {"name": "b"}], "system": [{"type": "text", "text": "Zażółć gęślą"}],
     "messages": [{"role": "user", "content": "hi"}]},
    {"model": "x" * 81, "max_tokens": None, "messages": "bad"},
    {"model": 5},
    {"thinking": "adaptive", "system": "text", "tools": None, "stream": False, "messages": []},
    {"thinking": None, "tools": {"a": 1}, "system": {"k": [1, 2, {"z": None}]}, "max_tokens": 4096},
    [1, 2, 3],
]
raw_bodies = [json.dumps(b, ensure_ascii=False) for b in bodies] + ["not json", "", "{\"model\":\"danaco-opus\"}"]
body_results = []
for text in raw_bodies:
    raw = text.encode("utf-8")
    body_results.append({"input": text, "model": rot.request_model(raw), "shape": rot.request_shape(raw)})

error_bodies = [
    '{"error":{"type":"permission_error","message":"Your organization has been disabled."}}',
    '{"error":{"type":"rate_limit_error","message":"Zażółć: limit"}}',
    '{"error":{"type":5,"message":null}}',
    '{"error":{"message":"only message"}}',
    '{"error":"string"}', '{"error":null}', '[]', 'garbage', '{}',
    '{"error":{"type":"' + "t" * 60 + '","message":"' + "m" * 300 + '"}}',
]
error_results = [{"input": b, "output": list(rot.provider_error(b.encode("utf-8"))),
                  "summary": rot.error_body_summary(b.encode("utf-8"))} for b in error_bodies]
organization = [{"input": [t, m], "output": rot.organization_denial(t, m)}
                for t, m in (("permission_error", "Organization X"), ("permission_error", "model"), ("other", "organization"))]

alias_inputs = ['{"model":"danaco-opus-4","max_tokens":1,"a":{"b":[1,2]}}', '{"model":"claude-opus-4"}', '{"x":1}', '[1]', 'bad',
                '{"model":"danaco-haiku","text":"Zażółć"}']
aliases = [{"input": t, "output": scope["alias_request_model"](t.encode("utf-8"), "danaco-", "claude-").decode("utf-8")}
           for t in alias_inputs]
pattern = scope["alias_response_pattern"]("claude-")
response_inputs = ['{"id":"claude-x","model" : "claude-opus-4","type":"message"}', '{"text":"claude-opus"}',
                   '{"model":\t"claude-haiku","id":\n"claude-y"}']
alias_responses = [{"input": t, "output": pattern.sub(rb"\1" + b"danaco-", t.encode("utf-8")).decode("utf-8")} for t in response_inputs]

pairs = [["Host", "gw"], ["Authorization", "Bearer secret"], ["X-Api-Key", "k"], ["x-danaco-session", "s"], ["X-Service-Name", "svc"],
         ["Accept-Encoding", "br, gzip;q=0.8, zstd, deflate"], ["User-Agent", "agent/1"], ["Connection", "keep-alive, x-extra"],
         ["X-Extra", "dropped"], ["Content-Type", "application/json"], ["Cookie", "c=1"], ["X-Bad", "a\r\nb"],
         ["anthropic-version", "2023-06-01"], ["Upgrade", "websocket"], ["Sec-WebSocket-Key", "abc"]]
provider_headers = [
    {"args": {"headers": pairs, "token": "TOKEN", "host": "api.example", "length": 42, "userAgent": ""},
     "output": hdr.headers_to_provider([tuple(p) for p in pairs], "TOKEN", "api.example", 42)},
    {"args": {"headers": pairs, "token": "TOKEN", "host": "api.example", "length": 7, "userAgent": "Danaco/1"},
     "output": hdr.headers_to_provider([tuple(p) for p in pairs], "TOKEN", "api.example", 7, user_agent="Danaco/1")},
    {"args": {"headers": pairs, "token": "TOKEN", "host": "api.example", "length": 0, "userAgent": "", "websocket": True},
     "output": hdr.headers_to_provider_websocket([tuple(p) for p in pairs], "TOKEN", "api.example")},
    {"args": {"headers": pairs, "token": "TOKEN", "host": "api.example", "length": 0, "userAgent": "UA", "websocket": True},
     "output": hdr.headers_to_provider_websocket([tuple(p) for p in pairs], "TOKEN", "api.example", user_agent="UA")},
]
for case in provider_headers:
    case["output"] = [list(p) for p in case["output"]]

allow = ["content-type", "retry-after", "anthropic-ratelimit-unified-*", "x-request-id"]
response_pairs = [["Content-Type", "application/json"], ["Content-Length", "5"], ["Anthropic-Organization-Id", "org"],
                  ["Retry-After", "5"], ["anthropic-ratelimit-unified-status", "rejected"], ["X-Other", "1"],
                  ["Transfer-Encoding", "chunked"], ["X-Request-Id", "a\nb"], ["x-request-id", "ok"],
                  ["Upgrade", "websocket"], ["Sec-WebSocket-Accept", "z"], ["Connection", "Upgrade"]]
client_headers = {
    "allow": allow, "headers": response_pairs,
    "output": [list(p) for p in hdr.headers_to_client([tuple(p) for p in response_pairs], tuple(allow))],
    "websocket": [list(p) for p in hdr.websocket_headers_to_client([tuple(p) for p in response_pairs], tuple(allow))],
}
accept = ["", "gzip", "br", "*", "gzip;q=0.5, br;q=1, identity", "GZIP , Deflate;q=0.1", "zstd, br"]
accepts = [{"input": a, "output": hdr.provider_accept_encoding(a)} for a in accept]
upgrades = [{"input": h, "output": hdr.websocket_upgrade(h)} for h in (
    {"upgrade": "WebSocket", "connection": "keep-alive, Upgrade"}, {"upgrade": "websocket"}, {"connection": "upgrade"}, {})]
internals = {"headers": pairs, "output": hdr.internal_headers([tuple(p) for p in pairs])}
org = [{"input": n, "output": hdr.organization_header(n)} for n in
       ("anthropic-organization-id", "X-Organization-Id", "openai-organization", "anthropic-org-x", "x-other", "My-Organization-Thing")]

result = {"exclusions": exclusions, "rejections": rejections, "reasons": reasons, "bodies": body_results,
          "errors": error_results, "organization": organization, "aliases": aliases, "aliasResponses": alias_responses,
          "providerHeaders": provider_headers, "clientHeaders": client_headers, "accepts": accepts,
          "upgrades": upgrades, "internals": internals, "organizationHeaders": org}
with open(OUT, "w", encoding="utf-8") as handle:
    json.dump(result, handle, ensure_ascii=False, indent=1)
print("ok", len(exclusions), "exclusion cases")
