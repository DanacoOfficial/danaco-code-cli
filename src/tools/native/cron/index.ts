// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: rejestr narzędzi programu harmonogramu sesji Code CLI.
// Odpowiedzialność: moduł gromadzi definicje narzędzi harmonogramu sesji (CronCreate, CronList oraz
// CronDelete) i udostępnia je zarówno jako wspólny, niemodyfikowalny wykaz, jak i jako pojedyncze pozycje.
// Zależności: moduł korzysta z typu ToolDefinition rdzenia narzędzi oraz z definicji narzędzi modułów
// create, delete i list programu harmonogramu.

import type { ToolDefinition } from "../core/index.ts";
import { cronCreate } from "./create.ts";
import { cronDelete } from "./delete.ts";
import { cronList } from "./list.ts";

/** Niemodyfikowalny wykaz definicji narzędzi harmonogramu udostępnianych przez program. */
const tools: readonly ToolDefinition[] = [cronCreate, cronList, cronDelete];

export { tools, cronCreate, cronList, cronDelete };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
