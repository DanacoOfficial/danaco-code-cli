// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { defineGroup, readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";
import { DEFAULT_STYLE_NAME } from "./styles.ts";

const OUTPUT_STYLE = defineGroup("OUTPUT_STYLE", {
  SELECTED: { kind: "string", fallback: DEFAULT_STYLE_NAME },
  DIRECTORY: { kind: "string", fallback: "output-styles" },
  MAX_FILE_BYTES: { kind: "number", fallback: 1048576 },
});

interface OutputStyleConfig {
  readonly selected: string;
  readonly directory: string;
  readonly maxFileBytes: number;
}

function resolveOutputStyleConfig(env: EnvSource): OutputStyleConfig {
  const values = readGroup(OUTPUT_STYLE, env);
  return {
    selected: values.SELECTED || DEFAULT_STYLE_NAME,
    directory: values.DIRECTORY,
    maxFileBytes: values.MAX_FILE_BYTES,
  };
}

export { OUTPUT_STYLE, resolveOutputStyleConfig };
export type { OutputStyleConfig };
