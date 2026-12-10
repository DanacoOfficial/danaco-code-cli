// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/workspace/ports.ts
// Responsibility:   Porty hosta narzędzi obszaru roboczego: zatrzymanie prac w tle, zmiana katalogu roboczego narzędzi i dostęp do pamięci automatycznej.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/** Praca w tle widoczna dla TaskStop. */
interface TaskInfo {
  id: string;
  tool: string;
  state: string;
}

/** Wynik żądania zatrzymania pracy. */
interface TaskStopOutcome {
  found: boolean;
  /** Stan po żądaniu: `stopping`, `stopped` albo stan końcowy pracy, która już się zakończyła. */
  state: string | null;
}

/** Wpis pamięci widoczny dla narzędzi pamięci. */
interface MemoryItem {
  id: string;
  scope: string;
  kind: string;
  text: string;
  pinned: boolean;
}

/** Dostęp do pamięci automatycznej sesji. */
interface MemoryPort {
  mode(): string;
  entries(): readonly MemoryItem[];
  /** Dodaje wpis; zwraca komunikat podsystemu pamięci. */
  add(scope: "project" | "user" | "session", text: string, type?: string): Promise<string>;
  /** Usuwa wpis; zwraca komunikat podsystemu pamięci. */
  forget(id: string): Promise<string>;
  directories(): { project: string; user: string };
}

/** Porty hosta; brak portu wyłącza zależne działanie z błędem `unavailable`. */
interface WorkspacePorts {
  tasks?: {
    list(): readonly TaskInfo[];
    stop(id: string): TaskStopOutcome;
  };
  /** Zmienia katalog roboczy narzędzi silnika na czas sesji. */
  setCwd?(path: string): void;
  memory?: MemoryPort;
}

export type { MemoryItem, MemoryPort, TaskInfo, TaskStopOutcome, WorkspacePorts };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
