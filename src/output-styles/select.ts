// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { builtinStyleRegistry } from "./styles.ts";
import type { OutputStyle, OutputStyleRegistry } from "./styles.ts";

// Precedencja warstw nakładanych na style wbudowane: plugin < user < project < policy.
interface OutputStyleLayers {
  readonly plugin?: readonly OutputStyle[];
  readonly user?: readonly OutputStyle[];
  readonly project?: readonly OutputStyle[];
  readonly policy?: readonly OutputStyle[];
}

interface OutputStyleFacts {
  readonly name: string;
  readonly isKeepingCodingInstructions: boolean;
}

function buildOutputStyleRegistry(layers: OutputStyleLayers = {}): Map<string, OutputStyle | null> {
  const registry = builtinStyleRegistry();
  for (const group of [layers.plugin, layers.user, layers.project, layers.policy]) {
    if (group === undefined) continue;
    for (const style of group) registry.set(style.name, style);
  }
  return registry;
}

function forcedPluginStyles(registry: OutputStyleRegistry): OutputStyle[] {
  const forced: OutputStyle[] = [];
  for (const style of registry.values()) {
    if (style !== null && style.source === "plugin" && style.forceForPlugin === true) forced.push(style);
  }
  return forced;
}

// Wymuszony styl pluginu ma pierwszeństwo, inaczej nazwa z wyboru, inaczej styl domyślny (null).
function selectOutputStyle(registry: OutputStyleRegistry, selectedName: string): OutputStyle | null {
  const forced = forcedPluginStyles(registry);
  if (forced.length > 0) return forced[0] ?? null;
  return registry.has(selectedName) ? registry.get(selectedName) ?? null : null;
}

function shouldKeepCodingInstructions(style: OutputStyle | null): boolean {
  return style === null || style.keepCodingInstructions === true;
}

function outputStylePrompt(style: OutputStyle | null): string | undefined {
  return style === null ? undefined : style.prompt;
}

function outputStyleTurnReminder(style: OutputStyle | null): string | undefined {
  return style?.turnReminder;
}

function outputStyleWaitingTurnReminder(style: OutputStyle | null): string | undefined {
  return style?.waitingTurnReminder;
}

function outputStyleFacts(style: OutputStyle | null): OutputStyleFacts | null {
  return style === null ? null : { name: style.name, isKeepingCodingInstructions: style.keepCodingInstructions === true };
}

export {
  buildOutputStyleRegistry,
  forcedPluginStyles,
  selectOutputStyle,
  shouldKeepCodingInstructions,
  outputStylePrompt,
  outputStyleTurnReminder,
  outputStyleWaitingTurnReminder,
  outputStyleFacts,
};
export type { OutputStyleLayers, OutputStyleFacts };
