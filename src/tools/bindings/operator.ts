// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Połączenie obszaru „operator”: rola Operatora, kolejka promptów, okna asystentów, punkty kontrolne, załączniki i głos.

import { operatorSessions } from "../../operator/session.ts";
import type { NativeBinding } from "./index.ts";

/** Interfejsy okien, załączników, głosu oraz — po podłączeniu pętli i modelu — strumień, sterowanie i klient modelu asystentów. */
const operatorBinding: NativeBinding = {
  name: "operator",
  services: (context) => operatorSessions.for(context.session.dir).services(),
};

export { operatorBinding };
