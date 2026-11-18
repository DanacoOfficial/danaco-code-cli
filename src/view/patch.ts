// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł patchy strumieniowych widoku. Odpowiada za przyrostowe zmiany ViewModel
// (dołożenie, zastąpienie, zmianę props, usunięcie) oraz za ich koalescencję przed wysyłką.

// --- Konstruktory patchy ---
import type { ViewNode, ViewPatch } from "./view-model.ts";

/**
 * Tworzy patch dołączający węzeł do kanału. Bez `targetId` dokłada na końcu korzenia kanału,
 * z `targetId` dokłada jako dziecko wskazanego węzła.
 */
function appendPatch(channel: string, node: ViewNode, targetId?: string): ViewPatch {
  return targetId === undefined
    ? { channel, op: "append", node }
    : { channel, op: "append", node, targetId };
}

/**
 * Tworzy patch zastępujący węzeł nowym. Bez `targetId` zastępuje korzeń kanału, z `targetId`
 * zastępuje wskazany węzeł.
 */
function replacePatch(channel: string, node: ViewNode, targetId?: string): ViewPatch {
  return targetId === undefined
    ? { channel, op: "replace", node }
    : { channel, op: "replace", node, targetId };
}

/**
 * Tworzy patch zmieniający same właściwości wskazanego węzła, bez wymiany jego poddrzewa.
 */
function propsPatch(channel: string, targetId: string, props: Record<string, unknown>): ViewPatch {
  return { channel, op: "props", targetId, props };
}

/**
 * Tworzy patch usuwający wskazany węzeł z kanału.
 */
function removePatch(channel: string, targetId: string): ViewPatch {
  return { channel, op: "remove", targetId };
}

// --- Koalescencja kolejnych patchy props na tym samym celu ---
/**
 * Scala następujące po sobie patche typu props o tym samym kanale i celu w jeden, łącząc ich
 * właściwości. Patche innych typów i na innych celach zostają nienaruszone i w kolejności.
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
