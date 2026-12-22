<p align="right"><b>English</b> · <a href="README.pl.md">Polski</a></p>

<a href="https://code.danaco-group.pl"><img src="gallery/showcase/hero.webp" alt="Danaco Code CLI: understand, plan, execute, verify" width="100%"></a>

<p align="center">
  <a href="https://code.danaco-group.pl"><b>Website</b></a> ·
  <a href="https://code.danaco-group.pl/docs/"><b>Documentation</b></a> ·
  <a href="docs/features.md"><b>Features</b></a> ·
  <a href="docs/security.md"><b>Security</b></a>
</p>

Danaco Code CLI is a coding agent for Linux and Windows. It starts in the directory of your project, reads the files, proposes a plan, does the work within the permissions you set and reports what it changed.

## Give it a task

```sh
cd ~/app
danaco "add input validation to the signup form and run the tests"
```

## Four steps of every task

<img src="gallery/showcase/four-steps.webp" alt="Understand, plan, execute, verify" width="100%">

The mark of Code CLI has four bands, one for each step. The steps always come in the same order.

## In the terminal

<img src="gallery/motion/terminal.webp" alt="danaco --version and danaco --help in version 0.1.0" width="100%">

The interface speaks English and Polish.

## One command away

<img src="gallery/showcase/commands.webp" alt="Commands for sessions, background work, other machines, tools, reviews and updates" width="100%">

[All features](docs/features.md)

## You set the limits

| Mode | What the agent does |
|---|---|
| `default` | asks before a change |
| `plan` | only plans and changes nothing |
| `acceptEdits` | edits files without a question |
| `dontAsk` | follows your rules and refuses the rest |
| `auto` | follows your rules and the automatic mode |
| `bypassPermissions` | asks nothing; for trusted directories only |

[More about security](docs/security.md)

## Terminal and desktop

The desktop application Danaco Code runs on the same engine. One window holds the sessions, the conversation, the files, the editor, the terminal, the Git panel and a browser. [Read about the desktop application](https://code.danaco-group.pl/product/desktop-app/)

## The whole product online

<a href="https://code.danaco-group.pl"><img src="gallery/motion/website.webp" alt="Scrolling through code.danaco-group.pl" width="100%"></a>

## Good to know

- Version 0.1.0 is an early release, before the stable version.
- The agent works with the models of Danaco Agent through the Danaco gateway and needs a Danaco account.
- Linux on x64 and arm64, Windows on x64.

## Contact

| | |
|---|---|
| **Licences, demonstrations** | [support@danaco-group.pl](mailto:support@danaco-group.pl) |
| **Questions and ideas** | [Discussions](https://github.com/DanacoOfficial/danaco-code-cli/discussions) |
| **Security reports** | [Security policy](SECURITY.md) |

## License

Copyright © 2026 Danaco Holding Group Sp. z o.o. All rights reserved. The source code is private. See [LICENSE](LICENSE).
