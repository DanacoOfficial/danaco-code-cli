// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł poprawek strumieniowych widoku. Odpowiada za przyrostowe zmiany `ViewModel`
// (dołożenie, zastąpienie, zmianę właściwości, usunięcie) oraz za ich łączenie przed wysyłką.

// --- Konstruktory poprawek ---
import type { ViewNode, ViewPatch } from "./view-model.ts";

/**
 * Tworzy poprawkę dołączającą węzeł do kanału. Bez `targetId` dokłada na końcu korzenia,
 * z `targetId` dokłada jako dziecko wskazanego węzła.
 */
function appendPatch(channel: string, node: ViewNode, targetId?: string): ViewPatch {
  return targetId === undefined
    ? { channel, op: "append", node }
    : { channel, op: "append", node, targetId };
}

/**
 * Tworzy poprawkę zastępującą węzeł nowym. Bez `targetId` zastępuje korzeń kanału,
 * z `targetId` zastępuje wskazany węzeł.
 */
function replacePatch(channel: string, node: ViewNode, targetId?: string): ViewPatch {
  return targetId === undefined
    ? { channel, op: "replace", node }
    : { channel, op: "replace", node, targetId };
}

/**
 * Tworzy poprawkę zmieniającą same właściwości wskazanego węzła, bez wymiany jego poddrzewa.
 */
function propsPatch(channel: string, targetId: string, props: Record<string, unknown>): ViewPatch {
  return { channel, op: "props", targetId, props };
}

/**
 * Tworzy poprawkę usuwającą wskazany węzeł z kanału.
 */
function removePatch(channel: string, targetId: string): ViewPatch {
  return { channel, op: "remove", targetId };
}

// --- Łączenie kolejnych poprawek właściwości na tym samym celu ---
/**
 * Scala następujące po sobie poprawki właściwości o tym samym kanale i celu w jedną, łącząc ich
 * właściwości. Poprawki innych typów i na innych celach zostają nienaruszone i w kolejności.
 */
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
