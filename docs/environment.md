<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/environment.md -->
<!-- Responsibility:   Opisuje zmienne środowiska produktu: nazewnictwo, moduł konfiguracji, walidację oraz nazwy narzucone przez dostawcę Code CLI. -->
<!-- Dependencies:     brak -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Zmienne środowiska

## Nazewnictwo

Każda zmienna produktu nazywa się `DANACO_CODE_CLI_<NAZWA>`. Zmienne są zebrane w grupach: zmienna główna grupy ma postać
`DANACO_CODE_CLI_<GRUPA>` (wyłącznik grupy), a zmienne podrzędne `DANACO_CODE_CLI_<GRUPA>_<KLUCZ>`. Pełny wzór z typem, wartością domyślną
i opisem leży w `.env.example` i powstaje z grup poleceniem `bun tools/config/env-example.ts --write`.

## Moduł konfiguracji

- Jedyne miejsce czytające środowisko procesu to `packages/config/src/environment.ts` (funkcja `processEnvironment`); reszta kodu dostaje źródło
  zmiennych jako parametr. Test `tests/integration/ci/environment-access.test.ts` pilnuje tej zasady dla `apps/`, `packages/`, `tools/` i `services/`.
- Wykaz zmiennych (`packages/config/src/registry-data.ts`, typ `RegistryEntry` w `registry.ts`) opisuje każdą zmienną: rodzaj (`string`, `number`,
  `boolean`, `list`), wartość domyślną, zakres (`range`), wartości dozwolone (`allowed`), status wymaganej (`required`) i opis. Funkcje
  `resolveVariable` i `inspectRegistry` rozstrzygają wartość z pochodzeniem i wynikiem walidacji; `validateEnvironment` zwraca zmienne o błędnej
  wartości albo wymagane i nieustawione, a `unknownVariables` wskazuje nazwy spoza wykazu (literówki).
- Grupy zmiennych deklaruje funkcja `defineGroup` (`packages/config/src/group.ts`); odczyt grupy jest tolerancyjny: błędna wartość jest zastępowana domyślną.
- Plik `.env.example` powstaje z wykazu poleceniem `bun tools/config/env-example.ts --write`; test `tests/integration/ci/env-example.test.ts` pilnuje
  jego aktualności, kompletności wykazu względem grup i kodu oraz zamrożonej listy nazw bez przedrostka produktu.

## Nazwy bez przedrostka produktu

Kod używa jeszcze nazw `DANACO_*` bez przedrostka `DANACO_CODE_CLI_`: nazw z wykazu dostawcy (poniżej), rodzin zmiennych o przedrostku budowanym
dynamicznie w narzędziach natywnych (`DANACO_TOOLS_*`, `DANACO_VM_*`) oraz identyfikatorów i znaczników tekstowych, które nie są zmiennymi. Lista tych
nazw jest zamrożona w teście `env-example.test.ts`: nowa zmienna dostaje przedrostek `DANACO_CODE_CLI_`.

## Nazwy narzucone przez dostawcę Code CLI

Nazwy z wykazu dostawcy zachowują pierwotną postać, ponieważ czytają je programy dostawcy i jego kontrola wersji (klasy `set`, `unset`,
`forbid`, `ignore`). Wykaz źródłowy to plik `code-cli-variables.json` w konfiguracji Code CLI serwera; produkt używa poniższych nazw.
Lista w kodzie: `packages/config/src/vendor-variables.ts`. Zmienne systemu operacyjnego (`HOME`, `PATH`, `TMPDIR`, `USER`, `DISPLAY`,
`WAYLAND_DISPLAY`, `SSH_CONNECTION`, `SSH_TTY`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`) są poza zakresem nazewnictwa produktu.

| Zmienna | Klasa |
|---|---|
| `ANTHROPIC_API_KEY` | `unset` |
| `ANTHROPIC_AUTH_TOKEN` | `unset` |
| `ANTHROPIC_BASE_URL` | `set` |
| `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` | `ignore` |
| `CLAUDE_CODE_AUTO_COMPACT_WINDOW` | `set` |
| `CLAUDE_CODE_BLOCKING_LIMIT_OVERRIDE` | `forbid` |
| `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS` | `set` |
| `CLAUDE_CODE_OAUTH_TOKEN` | `set` |
| `CLAUDE_CODE_SUBAGENT_MODEL` | `unset` |
| `CLAUDE_CODE_TMPDIR` | `set` |
| `CLAUDE_PLUGIN_ROOT` | `ignore` |
| `CLAUDE_PROJECT_DIR` | `ignore` |
| `DANACO_APP_COPY_PASSES` | `ignore` |
| `DANACO_APP_COPY_SETTLE_SECONDS` | `ignore` |
| `DANACO_APP_COPY_WAIT_SECONDS` | `ignore` |
| `DANACO_CATALOG` | `ignore` |
| `DANACO_CODE_CLI_REQUEST_AGENT` | `set` |
| `DANACO_CODE_CLI_SESSION_ID` | `set` |
| `DANACO_CONFIG_ROOT` | `ignore` |
| `DANACO_DOWNLOAD_TIMEOUT_SECONDS` | `ignore` |
| `DANACO_EXCHANGE_DIR` | `ignore` |
| `DANACO_HISTORY_LIMIT` | `ignore` |
| `DANACO_MANAGED_SOURCE` | `set` |
| `DANACO_NEXUS_HOST` | `ignore` |
| `DANACO_PARENT_SESSION` | `set` |
| `DANACO_PLATFORM` | `ignore` |
| `DANACO_PROGRAMS_MODE` | `ignore` |
| `DANACO_RELEASES_TEXT_TIMEOUT_SECONDS` | `ignore` |
| `DANACO_RELEASES_URL` | `ignore` |
| `DANACO_SESSION` | `set` |
| `DANACO_SESSION_SKIP` | `unset` |
| `DANACO_STORE_LOCK_TIMEOUT_MINUTES` | `ignore` |
| `DANACO_SUBAGENT` | `set` |
| `DANACO_SUBAGENT_LIMIT` | `ignore` |
| `DANACO_SUBAGENT_NUMBER` | `set` |
| `DANACO_TOOLS_CORE_AUDIT_FILE` | `ignore` |
| `DANACO_TOOLS_CORE_CACHE_DIR` | `ignore` |
| `DANACO_TOOLS_CORE_CACHE_MAX_MB` | `ignore` |
| `DANACO_TOOLS_CORE_CHARS_PER_TOKEN` | `ignore` |
| `DANACO_TOOLS_CORE_CURSOR_MAX` | `ignore` |
| `DANACO_TOOLS_CORE_CURSOR_TTL_S` | `ignore` |
| `DANACO_TOOLS_CORE_ETAG_LEN` | `ignore` |
| `DANACO_TOOLS_CORE_GUARDS_DIR` | `ignore` |
| `DANACO_TOOLS_CORE_MASK_RESULTS` | `ignore` |
| `DANACO_TOOLS_CORE_READ_TOOL` | `set` |
| `DANACO_TOOLS_CORE_REPORT_EXPORT_FORMAT` | `ignore` |
| `DANACO_TOOLS_CORE_RESULTS_DIR` | `ignore` |
| `DANACO_TOOLS_CORE_RESULT_MARGIN_PCT` | `ignore` |
| `DANACO_TOOLS_CORE_RESULT_MAX_CHARS` | `ignore` |
| `DANACO_TOOLS_CORE_SAVE_PREVIEW_LINES` | `ignore` |
| `DANACO_TOOLS_CORE_SAVE_TO_OVERWRITE` | `ignore` |
| `DANACO_TOOLS_CORE_SAVE_TO_ROOTS` | `ignore` |
| `DANACO_TOOLS_FILES_BACKUP` | `ignore` |
| `DANACO_TOOLS_FILES_BACKUP_DIR` | `ignore` |
| `DANACO_TOOLS_FILES_EDIT_BATCH` | `ignore` |
| `DANACO_TOOLS_FILES_EDIT_CONTEXT_LINES` | `ignore` |
| `DANACO_TOOLS_FILES_EDIT_DIFF` | `ignore` |
| `DANACO_TOOLS_FILES_EDIT_UNDO_KEEP` | `ignore` |
| `DANACO_TOOLS_FILES_EDIT_VALIDATE` | `ignore` |
| `DANACO_TOOLS_FILES_EDIT_WHITESPACE` | `ignore` |
| `DANACO_TOOLS_FILES_GLOB_EXCLUDE_DEFAULT` | `ignore` |
| `DANACO_TOOLS_FILES_GLOB_MAX_RESULTS` | `ignore` |
| `DANACO_TOOLS_FILES_GLOB_TIMEOUT_S` | `ignore` |
| `DANACO_TOOLS_FILES_GREP_BACKEND` | `ignore` |
| `DANACO_TOOLS_FILES_GREP_MAX_FILESIZE` | `ignore` |
| `DANACO_TOOLS_FILES_GREP_MAX_LINE_CHARS` | `ignore` |
| `DANACO_TOOLS_FILES_GREP_MAX_MATCHES` | `ignore` |
| `DANACO_TOOLS_FILES_GREP_THREADS` | `ignore` |
| `DANACO_TOOLS_FILES_GREP_TIMEOUT_S` | `ignore` |
| `DANACO_TOOLS_FILES_MAX_BYTES` | `ignore` |
| `DANACO_TOOLS_FILES_NOTEBOOK_OUTPUTS` | `ignore` |
| `DANACO_TOOLS_FILES_NOTEBOOK_SOURCE_MAX_CHARS` | `ignore` |
| `DANACO_TOOLS_FILES_NOTEBOOK_SYNTAX_CHECK` | `ignore` |
| `DANACO_TOOLS_FILES_READ_ENCODING_FALLBACK` | `ignore` |
| `DANACO_TOOLS_FILES_READ_FULL_MAX_BYTES` | `ignore` |
| `DANACO_TOOLS_FILES_READ_IMAGE_MAX_BYTES` | `ignore` |
| `DANACO_TOOLS_FILES_READ_IMAGE_MAX_DIM` | `ignore` |
| `DANACO_TOOLS_FILES_READ_IMAGE_MODE` | `ignore` |
| `DANACO_TOOLS_FILES_READ_MAX_CHARS` | `ignore` |
| `DANACO_TOOLS_FILES_READ_MAX_COLUMNS` | `ignore` |
| `DANACO_TOOLS_FILES_READ_MAX_LINES` | `ignore` |
| `DANACO_TOOLS_FILES_READ_NUMBERS` | `ignore` |
| `DANACO_TOOLS_FILES_READ_OUTLINE_THRESHOLD` | `ignore` |
| `DANACO_TOOLS_FILES_READ_PDF_IMAGE_PAGES` | `ignore` |
| `DANACO_TOOLS_FILES_READ_PDF_MAX_PAGES` | `ignore` |
| `DANACO_TOOLS_FILES_ROOTS_ALLOWED` | `ignore` |
| `DANACO_TOOLS_FILES_STALE_CHECK` | `ignore` |
| `DANACO_TOOLS_FILES_STATE_DIR` | `ignore` |
| `DANACO_TOOLS_FILES_WRITE_DIFF` | `ignore` |
| `DANACO_TOOLS_FILES_WRITE_SKIP_IDENTICAL` | `ignore` |
| `DANACO_TOOLS_FILES_WRITE_VALIDATE` | `ignore` |
| `DANACO_TOOLS_PROGRAMS_ASSIGNMENT_RELOAD` | `ignore` |
| `DANACO_TOOLS_SHELL_COLLAPSE_CR` | `ignore` |
| `DANACO_TOOLS_SHELL_COLLAPSE_REPEATS` | `ignore` |
| `DANACO_TOOLS_SHELL_ENV_ALLOWED` | `ignore` |
| `DANACO_TOOLS_SHELL_FOREGROUND` | `ignore` |
| `DANACO_TOOLS_SHELL_JOBS_DIR` | `ignore` |
| `DANACO_TOOLS_SHELL_JOBS_KEEP_DAYS` | `ignore` |
| `DANACO_TOOLS_SHELL_JOBS_MAX` | `ignore` |
| `DANACO_TOOLS_SHELL_JOBS_NOTIFY` | `ignore` |
| `DANACO_TOOLS_SHELL_JOBS_STALL_S` | `ignore` |
| `DANACO_TOOLS_SHELL_JOBS_WAIT_MAX_S` | `ignore` |
| `DANACO_TOOLS_SHELL_LIMIT_CPU_S` | `ignore` |
| `DANACO_TOOLS_SHELL_LIMIT_MEM_MB` | `ignore` |
| `DANACO_TOOLS_SHELL_OUTPUT_HEAD_RATIO` | `ignore` |
| `DANACO_TOOLS_SHELL_OUTPUT_MAX_CHARS` | `ignore` |
| `DANACO_TOOLS_SHELL_OUTPUT_MODE` | `ignore` |
| `DANACO_TOOLS_SHELL_PROGRESS_REGEX` | `ignore` |
| `DANACO_TOOLS_SHELL_QUIET_ON_SUCCESS` | `ignore` |
| `DANACO_TOOLS_SHELL_STRIP_ANSI` | `ignore` |
| `DANACO_TOOLS_SHELL_TIMEOUT_MAX_S` | `ignore` |
| `DANACO_TOOLS_SHELL_USAGE` | `ignore` |
| `DANACO_TOOLS_TASKS_AUTO_UNBLOCK` | `ignore` |
| `DANACO_TOOLS_TASKS_BOARD_SYNC` | `ignore` |
| `DANACO_TOOLS_TASKS_DEDUPE` | `ignore` |
| `DANACO_TOOLS_TASKS_DIR` | `ignore` |
| `DANACO_TOOLS_TASKS_HISTORY_KEEP` | `ignore` |
| `DANACO_TOOLS_TASKS_LIST_DONE_DAYS` | `ignore` |
| `DANACO_TOOLS_TASKS_LIST_FORMAT` | `ignore` |
| `DANACO_TOOLS_TASKS_MAX` | `ignore` |
| `DANACO_TOOLS_TASKS_NATIVE_DIR` | `ignore` |
| `DANACO_TOOLS_TASKS_NATIVE_SYNC` | `ignore` |
| `DANACO_TOOLS_TASKS_PROGRESS_BAR` | `ignore` |
| `DANACO_TOOLS_WEB_FETCH_BATCH` | `ignore` |
| `DANACO_TOOLS_WEB_FETCH_BATCH_MAX` | `ignore` |
| `DANACO_TOOLS_WEB_FETCH_CACHE_TTL_S` | `ignore` |
| `DANACO_TOOLS_WEB_FETCH_COMPRESSION` | `ignore` |
| `DANACO_TOOLS_WEB_FETCH_IMAGES` | `ignore` |
| `DANACO_TOOLS_WEB_FETCH_LINKS` | `ignore` |
| `DANACO_TOOLS_WEB_FETCH_MAIN_ONLY` | `ignore` |
| `DANACO_TOOLS_WEB_FETCH_MAX_BYTES` | `ignore` |
| `DANACO_TOOLS_WEB_FETCH_OUTLINE_THRESHOLD` | `ignore` |
| `DANACO_TOOLS_WEB_FETCH_PAGE_BYTES` | `ignore` |
| `DANACO_TOOLS_WEB_FETCH_RETRIES` | `ignore` |
| `DANACO_TOOLS_WEB_FETCH_REVALIDATE` | `ignore` |
| `DANACO_TOOLS_WEB_FETCH_TIMEOUT_S` | `ignore` |
| `DANACO_TOOLS_WEB_FETCH_USER_AGENT` | `ignore` |
| `DANACO_TOOLS_WEB_HOSTS_DENIED` | `ignore` |
| `DANACO_TOOLS_WEB_LOCAL_ALLOWED` | `ignore` |
| `DANACO_VERSION_CHECK_TIMEOUT_SECONDS` | `ignore` |
| `DANACO_WRITE_SCOPE` | `set` |
| `MAX_MCP_OUTPUT_TOKENS` | `set` |

---

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
