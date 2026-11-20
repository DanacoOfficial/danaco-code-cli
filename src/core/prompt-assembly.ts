// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Marker granicy części stałej i dynamicznej promptu systemowego. Prompt składa
// `composeSystemPrompt` sektora cache, a plan cache zdejmuje marker przed wysłaniem.

/**
 * Wszystko przed markerem musi być identyczne bajt po bajcie między żądaniami, inaczej unieważnia
 * prefiks cache.
 */
const SYSTEM_PROMPT_DYNAMIC_BOUNDARY = "__SYSTEM_PROMPT_DYNAMIC_BOUNDARY__";

export { SYSTEM_PROMPT_DYNAMIC_BOUNDARY };
