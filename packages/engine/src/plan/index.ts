// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/plan/index.ts
// Responsibility:   moduł gromadzi i ponownie udostępnia publiczne symbole składowych sektora planu, obejmujące konfigurację grupy zmiennych, czyste przejścia trybu planu, magazyn stanu planu oraz zapis i odczyt dokumentu planu, tworząc jedną stabilną powierzchnię importu dla pozostałych sektorów produktu.
// Dependencies:     moduł ponownie eksportuje symbole modułów keys, transitions, plan-store oraz plan-file tego sektora i nie wprowadza własnej logiki.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

export * from "./keys.ts";
export * from "./transitions.ts";
export * from "./plan-store.ts";
export * from "./plan-file.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
