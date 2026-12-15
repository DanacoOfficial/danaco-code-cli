# Danaco Code CLI: Architecture overview

The diagram shows the main parts of the product and the direction of requests. It omits hosts, addresses and implementation details.

```mermaid
flowchart LR
    U([User])
    C0["CLI<br/><small>terminal sessions</small>"]
    C1["SDK<br/><small>agent runtime</small>"]
    C2["Tools<br/><small>Danaco Code MCP</small>"]
    U --> C0
    C0 --> C1
    C0 --> C2
```

| Part | Role |
|---|---|
| CLI | terminal sessions |
| SDK | agent runtime |
| Tools | Danaco Code MCP |
