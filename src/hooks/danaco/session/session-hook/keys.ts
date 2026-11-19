// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Zmienne katalogów mają te same nazwy co na serwerze, aby Code CLI i narzędzia serwera
// korzystały z tych samych katalogów sesji.

import { defineGroup } from "../../../../config/index.ts";

const SESSIONS = defineGroup("SESSIONS", {
  ROOT: { kind: "optional" },
  USERS: { kind: "optional" },
  SERVER_ROOT: { kind: "optional" },
  ACCOUNTS: { kind: "list", fallback: ["danaco-official"] },
  IDENTITY_GROUP: { kind: "string", fallback: "danaco-official" },
});

export { SESSIONS };
