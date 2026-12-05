// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/permissions/gate-fixture.ts
// Responsibility:   Wspólne przygotowanie testów bramki: katalog roboczy i domowy w katalogu tymczasowym oraz stan uprawnień i kontekst zbudowane na nich.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import { createPermissionRuntime } from "@danaco-code-cli/engine/permissions/context.ts";
import type { GateHost, PermissionRuntime } from "@danaco-code-cli/engine/permissions/context.ts";
import type { GateContext } from "@danaco-code-cli/engine/permissions/gate.ts";
import type { PermissionRequest } from "@danaco-code-cli/engine/permissions/types.ts";

interface Workspace {
  root: string;
  cwd: string;
  home: string;
  outside: string;
  write(path: string, text: string): string;
  cleanup(): void;
}

/** Tworzy katalog sesji, katalog domowy i katalog spoza zakresu; ścieżki są kanoniczne. */
function createWorkspace(): Workspace {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "permission-gate-")));
  const cwd = join(root, "work");
  const home = join(root, "home");
  const outside = join(root, "outside");
  for (const directory of [cwd, home, outside]) mkdirSync(directory, { recursive: true });
  return {
    root,
    cwd,
    home,
    outside,
    write(path, text) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
      return path;
    },
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

function runtimeIn(workspace: Workspace, env: EnvSource = {}, host: Partial<GateHost> = {}): PermissionRuntime {
  return createPermissionRuntime({ DANACO_CODE_CLI_CODE_CONFIG_DIR: join(workspace.home, ".danaco"), ...env }, { cwd: workspace.cwd, home: workspace.home, ...host });
}

/** Kontekst z nadpisaniami jest migawką stanu zbudowanego w katalogu testu. */
function contextIn(workspace: Workspace, overrides: Partial<GateContext> = {}, env: EnvSource = {}, host: Partial<GateHost> = {}): GateContext {
  return { ...runtimeIn(workspace, env, host).context, ...overrides };
}

function request(overrides: Partial<PermissionRequest> = {}): PermissionRequest {
  return { tool: "Bash", input: {}, ...overrides };
}

export { createWorkspace, runtimeIn, contextIn, request };
export type { Workspace };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
