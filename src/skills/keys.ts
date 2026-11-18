// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { defineGroup } from "../config/index.ts";

const SKILLS = defineGroup("SKILLS", {
  DIRS: { kind: "list", fallback: [] },
  DESCRIPTION_LIMIT: { kind: "number", fallback: 1024 },
});

export { SKILLS };
