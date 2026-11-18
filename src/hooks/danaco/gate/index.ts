// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł zbiorczy bram zasobów Danaco (grupa RESOURCES). Udostępnia hook obowiązku odczytu skilla
// programów, hook obowiązku przeglądu wzorców, hook studia projektowego oraz ich zależności.

export { NEXUS_DIRECTORY, programsDirectory, programsHook } from "./programs-hook.ts";
export type { GateDeps } from "./programs-hook.ts";
export { patternsDirectory, requiredReviewHook } from "./required-review.ts";
export type { ReviewDeps } from "./required-review.ts";
export { SESSIONS, requiredStudioHook } from "./required-studio.ts";
export type { RequiredStudioDeps } from "./required-studio.ts";
export { STUDIO, VM, spawnClient } from "./studio-sessions.ts";
export type { ClientResult, ClientRunner, StudioDeps } from "./studio-sessions.ts";
