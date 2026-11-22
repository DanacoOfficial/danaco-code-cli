// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: model żądań operacji maszyn wirtualnych niezależny od formy wykonania.
// Odpowiedzialność: moduł definiuje typy akcji wejściowych (wskaźnika oraz ekranu dotykowego),
// opcje i warianty żądania renderowania, pełny zbiór operacji maszyny oraz strukturę żądania
// przekazywanego backendowi wybranej formy.
// Zależności: moduł korzysta z typu Pool opisującego pulę maszyn wirtualnych.

import type { Pool } from "./names.ts";

/** Akcja ekranu VNC (pule windows i design-studio); współrzędne w pikselach pełnego ekranu. */
type PointerAction =
  | { action: "move"; x: number; y: number }
  | { action: "click"; x: number; y: number; button: 1 | 3 }
  | { action: "type"; text: string }
  | { action: "paste"; text: string }
  | { action: "key"; key: string }
  | { action: "pause"; seconds: number };

/** Gest ekranu dotykowego puli android. */
type TouchAction =
  | { action: "tap"; x: number; y: number }
  | { action: "swipe"; x: number; y: number; x2: number; y2: number }
  | { action: "type"; text: string }
  | { action: "key"; key: string };

/** Opcje renderowania: liczba próbek, rozdzielczość, zakres klatek, format, jakość, liczba klatek na sekundę oraz współczynnik kompresji. */
interface RenderOptions {
  samples: number | null;
  resolution: string;
  frames: string;
  format: string;
  quality: string;
  fps: number | null;
  crf: number | null;
}

/** Żądanie renderowania: zlecenie zadania, wykaz zadań, anulowanie zadania albo pobranie wyniku zadania. */
type RenderRequest =
  | { mode: "order"; path: string; options: RenderOptions }
  | { mode: "list"; all: boolean }
  | { mode: "cancel"; id: string }
  | { mode: "fetch"; id: string; targetDir: string };

/** Działanie na migawce maszyny: utworzenie, lista, przywrócenie albo usunięcie (tylko forma lokalna). */
type SnapshotAction = "create" | "list" | "restore" | "delete";

/** Pola `sourceDir`, `targetDir`, `targetFile` i `project` to ścieżki hosta Code CLI, pozostałe ścieżki leżą w maszynie. */
type VmOperation =
  | { op: "pools" }
  | { op: "status" }
  | { op: "start"; queueS: number; device: string; project: string }
  | { op: "stop" }
  | { op: "exec"; command: string; commandTimeoutS: number; desktop: boolean }
  | { op: "upload"; sourceDir: string; replace: boolean }
  | { op: "download"; paths: readonly string[]; targetDir: string }
  | { op: "screenshot"; targetFile: string }
  | { op: "pointer"; actions: readonly PointerAction[] }
  | { op: "touch"; action: TouchAction }
  | { op: "install"; file: string }
  | { op: "launch"; packageName: string; activity: string }
  | { op: "ui" }
  | { op: "logcat"; packageName: string; lines: number | null; filter: string }
  | { op: "render"; render: RenderRequest }
  | { op: "sheet"; targetFile: string; file: string }
  | { op: "preview" }
  | { op: "profile"; next: string }
  | { op: "snapshot"; action: SnapshotAction; name: string };

/** Nazwa operacji maszyny, czyli wartość pola `op` operacji. */
type OperationName = VmOperation["op"];
/** Wariant operacji odpowiadający podanej nazwie operacji. */
type OperationOf<N extends OperationName> = Extract<VmOperation, { op: N }>;

/** Żądanie niezależne od formy; `profile` to publiczna nazwa profilu sandboxa studia, w pozostałych pulach pusta. */
interface VmRequest {
  environment: Pool;
  vmSession: string;
  profile: string;
  timeoutS: number;
  operation: VmOperation;
}

export type { SnapshotAction, PointerAction, TouchAction, RenderOptions, RenderRequest, VmOperation, OperationName, OperationOf, VmRequest };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
