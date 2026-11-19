// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Poprawki `ViewModel` i ich łączenie.

import type { ViewNode, ViewPatch } from "./view-model.ts";

/** Bez `targetId` dokłada na końcu korzenia, z nim jako dziecko węzła. */
function appendPatch(channel: string, node: ViewNode, targetId?: string): ViewPatch {
  return targetId === undefined
    ? { channel, op: "append", node }
    : { channel, op: "append", node, targetId };
}

/** Bez `targetId` zastępuje korzeń kanału, z nim wskazany węzeł. */
function replacePatch(channel: string, node: ViewNode, targetId?: string): ViewPatch {
  return targetId === undefined
    ? { channel, op: "replace", node }
    : { channel, op: "replace", node, targetId };
}

function propsPatch(channel: string, targetId: string, props: Record<string, unknown>): ViewPatch {
  return { channel, op: "props", targetId, props };
}

function removePatch(channel: string, targetId: string): ViewPatch {
  return { channel, op: "remove", targetId };
}

/** Scala kolejne poprawki właściwości o tym samym kanale i celu. */
function coalescePatches(patches: ViewPatch[]): ViewPatch[] {
  const out: ViewPatch[] = [];
  for (const patch of patches) {
    const last = out[out.length - 1];
    if (
      patch.op === "props" &&
      patch.props !== undefined &&
      last !== undefined &&
      last.op === "props" &&
      last.props !== undefined &&
      last.channel === patch.channel &&
      last.targetId === patch.targetId
    ) {
      out[out.length - 1] = { ...last, props: { ...last.props, ...patch.props } };
      continue;
    }
    out.push(patch);
  }
  return out;
}

export { appendPatch, replacePatch, propsPatch, removePatch, coalescePatches };
