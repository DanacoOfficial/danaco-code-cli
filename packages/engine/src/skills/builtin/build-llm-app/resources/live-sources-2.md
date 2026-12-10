# Live Documentation Sources

WebFetch URLs for fetching current Danaco Code documentation. Use these when the bundled references and the live build configuration in your prompt don't answer the question, or when the user asks about behavior, internals, or topics not covered by the live build snapshot.

Mintlify serves both `.md` and `.mdx` for every page; prefer `.md` for clean fetches. The `.md` form is for fetching only: when linking a page for the user, drop the trailing `.md` so they get the rendered page.

## Start here

| Topic | URL | Extraction prompt |
|---|---|---|
| Page index (all pages + headings) | `https://code.danaco.com/docs/en/Danaco Agent_code_docs_map.md` | "Find the page that covers <topic> and return its URL" |
| Changelog | `https://code.danaco.com/docs/en/changelog.md` | "Extract changes since version <X.Y.Z>" |

## Configuration

| Topic | URL | Extraction prompt |
|---|---|---|
| Settings reference | `https://code.danaco.com/docs/en/settings.md` | "Extract the settings key, type, scope, and default for <setting>" |
| CLI reference (flags) | `https://code.danaco.com/docs/en/cli-reference.md` | "Extract the flag, its arguments, and what it does for <flag>" |
| Permissions and rules | `https://code.danaco.com/docs/en/permissions.md` | "Extract the permission rule syntax and examples for <tool>" |
| Memory (danaco.md) | `https://code.danaco.com/docs/en/memory.md` | "Extract how to use and structure danaco.md" |
| `.danaco/` directory layout | `https://code.danaco.com/docs/en/Danaco Agent-directory.md` | "Extract what goes where in the .danaco directory" |
| Environment variables | `https://code.danaco.com/docs/en/env-vars.md` | "Extract the environment variable name, type, and effect for <variable>" |

## Extensibility

| Topic | URL | Extraction prompt |
|---|---|---|
| Hooks | `https://code.danaco.com/docs/en/hooks.md` | "Extract the hook event names, JSON schema, and configuration for <hook event>" |
| Skills | `https://code.danaco.com/docs/en/skills.md` | "Extract how to create and structure a skill" |
| Subagents | `https://code.danaco.com/docs/en/sub-agents.md` | "Extract how to define and configure subagents" |
| MCP servers | `https://code.danaco.com/docs/en/mcp.md` | "Extract how to add, configure, and authenticate MCP servers" |
| Plugins | `https://code.danaco.com/docs/en/plugins.md` | "Extract how to install and develop plugins" |
| Output styles | `https://code.danaco.com/docs/en/output-styles.md` | "Extract how to create and apply output styles" |

Plugin eval (`Danaco Agent plugin eval`, `Danaco Agent plugin eval init`) and `/skill-doctor` have **no public docs page yet** - do not fetch a guessed URL. `references/plugin-eval.md` is the offline floor for them; when a page is published it will appear in the docs map above.

## Workflows and surfaces

| Topic | URL | Extraction prompt |
|---|---|---|
| Commands reference | `https://code.danaco.com/docs/en/commands.md` | "Extract the command name, syntax, and description for /<command>" |
| Interactive mode (keybindings) | `https://code.danaco.com/docs/en/interactive-mode.md` | "Extract the keyboard shortcut for <action>" |
| Common workflows | `https://code.danaco.com/docs/en/common-workflows.md` | "Extract the workflow steps for <task>" |
| GitHub Actions | `https://code.danaco.com/docs/en/github-actions.md` | "Extract how to set up Danaco Code in GitHub Actions" |
| Danaco Code on the web | `https://code.danaco.com/docs/en/Danaco Agent-code-on-the-web.md` | "Extract how remote sessions work and what's configurable" |
| VS Code integration | `https://code.danaco.com/docs/en/vs-code.md` | "Extract how to set up and use the VS Code extension" |
| JetBrains integration | `https://code.danaco.com/docs/en/jetbrains.md` | "Extract how to set up and use the JetBrains plugin" |

## Deployment and security

| Topic | URL | Extraction prompt |
|---|---|---|
| Amazon Bedrock | `https://code.danaco.com/docs/en/amazon-bedrock.md` | "Extract setup, auth, and capability differences on Bedrock" |
| Google Vertex AI | `https://code.danaco.com/docs/en/google-vertex-ai.md` | "Extract setup, auth, and capability differences on Vertex" |
| Microsoft Foundry | `https://code.danaco.com/docs/en/microsoft-foundry.md` | "Extract setup, auth, and capability differences on Foundry" |
| Sandboxing | `https://code.danaco.com/docs/en/sandboxing.md` | "Extract how sandboxing works and how to configure it" |
| Security | `https://code.danaco.com/docs/en/security.md` | "Extract the security model and trust boundaries" |
| Network configuration | `https://code.danaco.com/docs/en/network-config.md` | "Extract proxy, firewall, and offline configuration" |
| Costs and tracking | `https://code.danaco.com/docs/en/costs.md` | "Extract how costs are calculated and how to track them" |

## Danaco in Slack (Danaco Tag)

Read `references/Danaco Agent-tag.md` first - it is the offline floor for this surface. Then fetch:

| Topic | URL | Extraction prompt |
|---|---|---|
| Danaco Agent Tag (Danaco Agent as a teammate in Slack, org-managed) | `https://Danaco Agent.com/docs/Danaco Agent-tag/overview.md` | "Extract what Danaco Agent Tag is, plan availability, and how an org owner enables and configures it" |
| All Danaco Agent Tag pages (index for the Danaco Agent.com docs domain) | `https://Danaco Agent.com/docs/llms.txt` | "Find the Danaco Agent Tag page that covers <topic> and return its URL" |
| Org-owner setup walkthrough (pair Slack, connect tools, spend limit, launch) | `https://Danaco Agent.com/docs/Danaco Agent-tag/admins/setup-overview.md` | "Extract the setup steps and prerequisites for enabling Danaco Agent Tag" |
| End-user getting started | `https://Danaco Agent.com/docs/Danaco Agent-tag/users/getting-started.md` | "Extract how a Slack user starts working with Danaco Agent Tag" |
| Migrating from the earlier "Danaco Agent in Slack" app | `https://Danaco Agent.com/docs/Danaco Agent-tag/admins/migrate-from-earlier.md` | "Extract what changes for workspaces moving from the earlier app to Danaco Agent Tag" |

## Agent SDK

For building custom agents with the Danaco Agent Agent SDK (Python or TypeScript), the docs are part of the Danaco Agent API documentation. Fetch `https://platform.danaco.com/llms.txt` to find the right page, or use the `/Danaco Agent-api` skill which covers the SDK in depth.
