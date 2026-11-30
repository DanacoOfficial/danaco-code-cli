// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: view/patch (sektor view Danaco Code).
// Odpowiedzialność: moduł udostępnia konstruktory poprawek modelu widoku odpowiadające
//   operacjom dołożenia, zastąpienia, zmiany właściwości oraz usunięcia węzła, a także
//   funkcję scalającą sąsiadujące poprawki właściwości tego samego celu. Poprawki
//   opisują przyrostowe zmiany modelu widoku przesyłane kanałem strumienia widoku.
// Zależności: typy `ViewNode` oraz `ViewPatch` z modułu `view-model` tego samego sektora.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { ViewNode, ViewPatch } from "./view-model.ts";

/**
 * Tworzy poprawkę dołożenia węzła do wskazanego kanału strumienia widoku.
 *
 * @param channel Nazwa kanału strumienia widoku, do którego odnosi się poprawka.
 * @param node Węzeł widoku dokładany do modelu.
 * @param targetId Identyfikator węzła nadrzędnego; po jego pominięciu węzeł jest
 *   dokładany na końcu korzenia kanału, a po podaniu jako dziecko wskazanego węzła.
 * @returns Poprawka widoku z operacją dołożenia.
 */
function appendPatch(channel: string, node: ViewNode, targetId?: string): ViewPatch {
  return targetId === undefined
    ? { channel, op: "append", node }
    : { channel, op: "append", node, targetId };
}

/**
 * Tworzy poprawkę zastąpienia węzła w wskazanym kanale strumienia widoku.
 *
 * @param channel Nazwa kanału strumienia widoku, do którego odnosi się poprawka.
 * @param node Węzeł widoku wstawiany w miejsce istniejącego.
 * @param targetId Identyfikator zastępowanego węzła; po jego pominięciu zastępowany jest
 *   korzeń kanału, a po podaniu wskazany węzeł.
 * @returns Poprawka widoku z operacją zastąpienia.
 */
function replacePatch(channel: string, node: ViewNode, targetId?: string): ViewPatch {
  return targetId === undefined
    ? { channel, op: "replace", node }
    : { channel, op: "replace", node, targetId };
}

/**
 * Tworzy poprawkę zmiany właściwości wskazanego węzła.
 *
 * @param channel Nazwa kanału strumienia widoku, do którego odnosi się poprawka.
 * @param targetId Identyfikator węzła, którego właściwości są zmieniane.
 * @param props Mapa właściwości nadpisywanych w węźle docelowym.
 * @returns Poprawka widoku z operacją zmiany właściwości.
 */
function propsPatch(channel: string, targetId: string, props: Record<string, unknown>): ViewPatch {
  return { channel, op: "props", targetId, props };
}

/**
 * Tworzy poprawkę usunięcia wskazanego węzła z kanału strumienia widoku.
 *
 * @param channel Nazwa kanału strumienia widoku, do którego odnosi się poprawka.
 * @param targetId Identyfikator usuwanego węzła.
 * @returns Poprawka widoku z operacją usunięcia.
 */
function removePatch(channel: string, targetId: string): ViewPatch {
  return { channel, op: "remove", targetId };
}

/**
 * Scala kolejne poprawki zmiany właściwości odnoszące się do tego samego kanału oraz
 * tego samego węzła docelowego, łącząc ich mapy właściwości w jedną poprawkę. Poprawki
 * innych rodzajów oraz poprawki właściwości o różnym kanale lub celu pozostają osobne,
 * a ich kolejność jest zachowana.
 *
 * @param patches Uporządkowana lista poprawek widoku do scalenia.
 * @returns Nowa lista poprawek, w której sąsiadujące poprawki właściwości tego samego
 *   celu zostały połączone.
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
