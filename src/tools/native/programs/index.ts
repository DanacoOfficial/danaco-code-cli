// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { ToolDefinition } from "../core/index.ts";
import { catalogTool, categoryTools } from "./browse.ts";
import { describeTool } from "./describe.ts";
import { runTool } from "./run.ts";
import { searchTool } from "./search.ts";

/** Narzędzia programu `programs`: cztery wspólne i po jednym na kategorię katalogu z tabeli `data/categories.json`. */
const tools: readonly ToolDefinition[] = [searchTool as ToolDefinition, catalogTool as ToolDefinition, describeTool as ToolDefinition, runTool as ToolDefinition, ...categoryTools()];

export { tools };
export { categoryTools, categoryNames } from "./browse.ts";
export type { CategoryName } from "./browse.ts";
export { programsCards } from "./api.ts";
export type { ProgramsCards } from "./api.ts";
export type { CommandReview } from "./precheck.ts";
