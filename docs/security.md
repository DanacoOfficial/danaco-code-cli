[← Danaco Code CLI](../README.md) · [Polski](security.pl.md)

# Security

The agent changes files and runs commands, so every call passes a permission gate that you control.

| | |
|---|---|
| **Permissions** | Six modes and rules for single tools. `--disallowed-tools Write,Edit` keeps the agent from changing files. |
| **Trusted directories** | The settings of a project can always tighten permissions, but can widen them only in a directory you trust. |
| **Credentials** | Tokens are kept in the key store of the system or in an encrypted file. `danaco status` shows their source, never their value. |
| **Telemetry** | Off by default. |

Full description: [code.danaco-group.pl/quality/security](https://code.danaco-group.pl/quality/security/)

Vulnerabilities are reported privately: see the [security policy](../SECURITY.md).
