// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/view/index.ts
// Responsibility:   moduł gromadzi i ponownie eksportuje publiczny interfejs sektora widoku, udostępniając w jednym punkcie kontrakt modelu widoku, konstruktory węzłów oraz operacje na poprawkach strumienia widoku. Dzięki temu konsumenci sektora korzystają ze stabilnej powierzchni importu niezależnej od wewnętrznego podziału na moduły składowe.
// Dependencies:     moduły `view-model`, `builders` oraz `patch` tego samego sektora.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

export * from "./view-model.ts";
export * from "./builders.ts";
export * from "./patch.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
