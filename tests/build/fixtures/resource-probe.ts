// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Sonda zasobów wbudowanych: kompilowana do pliku wykonywalnego i uruchamiana na hoście bez
// repozytorium. Odczytuje prompt systemowy asystenta, przewodnik, styl wyjścia i cennik, a wynik
// wypisuje jako jeden wiersz JSON na standardowym wyjściu.

import { ModelCatalog, catalogDefaults } from "../../../src/core/model-catalog.ts";
import { DEFAULT_PRICING } from "../../../src/core/pricing.ts";
import { resolveCoreConfig } from "../../../src/core/keys.ts";
import { readResource, resourceSource } from "../../../src/core/resources.ts";
import { builtinStyleRegistry } from "../../../src/output-styles/styles.ts";
import { PROFILES } from "../../../src/tools/native/sub-assist/shared/profile.ts";
import { loadInstructions } from "../../../src/tools/native/sub-assist/shared/instructions.ts";

const GUIDE = "tools/native/vm/guides/linux-local.md";
const instructions = loadInstructions(PROFILES.subprom);
const styles = [...builtinStyleRegistry().values()].filter((style) => style !== null);
const catalog = new ModelCatalog([], catalogDefaults(resolveCoreConfig({})));

process.stdout.write(
  JSON.stringify({
    systemPromptLength: instructions.system.length,
    skillLength: instructions.skill.length,
    guideSource: resourceSource(GUIDE),
    guideLength: readResource(GUIDE).length,
    styleNames: styles.map((style) => style.name),
    stylePromptLength: styles[0]?.prompt.length ?? 0,
    pricingInputPerM: DEFAULT_PRICING.inputPerM,
    catalogSize: catalog.size,
  }) + "\n",
);

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
