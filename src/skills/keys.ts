// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { defineGroup } from "../config/index.ts";

const SKILLS = defineGroup("SKILLS", {
  DIRS: { kind: "list", fallback: [] },
  DESCRIPTION_LIMIT: { kind: "number", fallback: 1024 },
  USER_DIR: { kind: "string", fallback: "~/.danaco/skills" },
  PROJECT_DIR_NAME: { kind: "string", fallback: ".danaco/skills" },
  DISABLED: { kind: "list", fallback: [] },
});

export { SKILLS };
