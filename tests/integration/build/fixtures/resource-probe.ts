// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           tests/integration/build/fixtures/resource-probe.ts
// Responsibility:   Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official Sonda zasobów wbudowanych: kompilowana do pliku wykonywalnego i uruchamiana na hoście bez repozytorium. Odczytuje prompt systemowy asystenta, przewodnik, styl wyjścia i cennik, a wynik wypisuje jako jeden wiersz JSON na standardowym wyjściu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { ModelCatalog, catalogDefaults } from "@danaco-code-cli/engine/core/model-catalog.ts";
import { DEFAULT_PRICING } from "@danaco-code-cli/engine/core/pricing.ts";
import { resolveCoreConfig } from "@danaco-code-cli/engine/core/keys.ts";
import { readResource, resourceSource } from "@danaco-code-cli/engine/core/resources.ts";
import { builtinStyleRegistry } from "@danaco-code-cli/engine/output-styles/styles.ts";
import { PROFILES } from "@danaco-code-cli/engine/tools/native/sub-assist/shared/profile.ts";
import { loadInstructions } from "@danaco-code-cli/engine/tools/native/sub-assist/shared/instructions.ts";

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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
