[← Danaco Code CLI](../README.md) · [Polski](features.pl.md)

# Features

## Sessions

| You want to | Use |
|---|---|
| continue the last session | `danaco -c` |
| choose a session | `danaco -r [id]` |
| branch a session into a new one | `--fork-session` |
| go back to an earlier turn | `/rewind` |
| shorten a long history | `/compact` |

## Work in the background

`danaco --bg "message"` starts a session in the background. `danaco bg list`, `logs`, `attach` and `stop` manage it. Subagents and teams of agents split a larger task.

## Where the work runs

| Place | How |
|---|---|
| This computer | the default |
| A Linux host over SSH | `danaco --ssh build-host` |
| Danaco Environments in the cloud | `danaco --cloud "task"` |
| This computer, controlled from a phone | `danaco remote-control` |

## Extensions

| | |
|---|---|
| **MCP servers** | tools from other programs and services |
| **Hooks** | your commands at the events of a session |
| **Plugins** | commands, agents, skills, hooks and MCP servers in one package |
| **Skills** | instructions the agent loads when a task needs them |

## Reviews

`danaco critique` reviews a set of changes, `danaco ultrareview` lets several agents review it, and `--from-pr` starts a session with the context of a pull request.

Full description: [code.danaco-group.pl/product/features](https://code.danaco-group.pl/product/features/)
