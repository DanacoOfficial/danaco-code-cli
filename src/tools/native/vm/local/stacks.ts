// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { Pool } from "../names.ts";
import { ANDROID_STACK } from "./android.ts";
import { LINUX_STACK } from "./linux.ts";
import type { LocalStack } from "./stack.ts";
import { STUDIO_STACK } from "./studio.ts";
import { WINDOWS_STACK } from "./windows.ts";

const LOCAL_STACKS: Readonly<Record<Pool, LocalStack>> = {
  linux: LINUX_STACK,
  windows: WINDOWS_STACK,
  android: ANDROID_STACK,
  "design-studio": STUDIO_STACK,
};

export { LOCAL_STACKS };
