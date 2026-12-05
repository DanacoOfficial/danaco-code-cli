// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/git/index.ts
// Responsibility:   Moduł stanowi publiczny punkt wejścia integracji narzędzi git z warstwą kryptografii. Udostępnia weryfikację podpisów rewizji wobec skonfigurowanego magazynu zaufania, weryfikację zbiorów rewizji i zakresów wraz z oceną polityki oraz podpisywanie rewizji sterowane konfiguracją DANACO_CRYPTO_*.
// Dependencies:     moduły signature-verification, commit-signing i verify.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

export * from "./signature-verification.ts";
export * from "./commit-signing.ts";
export * from "./verify.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
