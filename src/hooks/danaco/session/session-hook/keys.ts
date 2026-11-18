// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Zmienne katalogów nazywają się jak na serwerze, żeby silnik i narzędzia serwera widziały
// te same katalogi sesji.

import { defineGroup } from "../../../../config/index.ts";

const SESSIONS = defineGroup("SESSIONS", {
  ROOT: { kind: "optional" },
  USERS: { kind: "optional" },
  SERVER_ROOT: { kind: "optional" },
  ACCOUNTS: { kind: "list", fallback: ["danaco-official"] },
  IDENTITY_GROUP: { kind: "string", fallback: "danaco-official" },
});

export { SESSIONS };
