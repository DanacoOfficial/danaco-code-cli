// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../core/index.ts";
import { FORMS } from "./backend.ts";
import type { VmForm } from "./backend.ts";
import { textOf } from "./call.ts";
import type { Call } from "./call.ts";
import type { Pool } from "./names.ts";
import type { VmSettings } from "./settings.ts";
import { AREA } from "./state.ts";

/** Dokumentacja ośmiu trybów leży obok programu, także w kopii programu wpiętej w Code CLI. */
const PROGRAM_GUIDES = join(import.meta.dir, "guides");
const GUIDES_AREA = AREA + "/guides/";
const HEADING = /^(#{2,3}) +(.+?)\s*$/;
const CONTENTS = "Spis treści";

interface GuideRecord {
  environment: Pool;
  forms: VmForm[];
  path: string;
  text: string;
}

function guidesDir(settings: VmSettings): string {
  return settings.guidesDir === "" ? PROGRAM_GUIDES : settings.guidesDir;
}

function guidePath(settings: VmSettings, environment: Pool, form: VmForm): string {
  return join(guidesDir(settings), environment + "-" + form + ".md");
}

function readGuide(settings: VmSettings, environment: Pool, form: VmForm): string {
  const path = guidePath(settings, environment, form);
  try {
    return readFileSync(path, "utf8");
  } catch {
    throw new ToolError("guide_unavailable", "Dokumentacja środowiska " + environment + " w formie " + form + " jest nieczytelna (" + path + ").", "Sprawdź DANACO_TOOLS_VM_GUIDES_DIR.");
  }
}

function guideForms(call: Call): VmForm[] {
  return textOf(call.input, "form") === "" ? [...FORMS] : [call.form];
}

/** Zapisuje dokumentację środowiska w `$DANACO_SESSION/native/vm/guides/`: `<środowisko>-<forma>.md` albo `<środowisko>.md` dla obu form. */
function writeGuide(call: Call): GuideRecord {
  const forms = guideForms(call);
  const text = forms.map((form) => readGuide(call.settings, call.pool, form)).join("\n\n");
  const name = forms.length === 1 ? call.pool + "-" + forms[0] : call.pool;
  return { environment: call.pool, forms, path: call.context.session.write(GUIDES_AREA + name + ".md", text), text };
}

function guideLine(guide: GuideRecord): string {
  return "dokumentacja środowiska " + guide.environment + " (" + guide.forms.join(", ") + "): " + guide.path + " (" + guide.text.length + " zn.)";
}

function guideData(guide: GuideRecord): Record<string, unknown> {
  return { path: guide.path, forms: guide.forms, chars: guide.text.length };
}

/** Nagłówki rozdziałów i podrozdziałów dokumentacji bez spisu treści, w kolejności dokumentu i bez powtórzeń. */
function guideHeadings(text: string): string[] {
  const found = text.split("\n").flatMap((line) => {
    const heading = HEADING.exec(line)?.[2];
    return heading === undefined || heading === CONTENTS ? [] : [heading];
  });
  return [...new Set(found)];
}

/** Rozdział, którego nagłówek zawiera podany tekst: od nagłówka do następnego nagłówka tego samego albo wyższego poziomu. */
function guideSection(text: string, wanted: string): string | undefined {
  const lines = text.split("\n");
  const needle = wanted.toLowerCase();
  const start = lines.findIndex((line) => {
    const heading = HEADING.exec(line)?.[2];
    return heading !== undefined && heading !== CONTENTS && heading.toLowerCase().includes(needle);
  });
  if (start < 0) return undefined;
  const level = HEADING.exec(lines[start] ?? "")?.[1]?.length ?? 2;
  const length = lines.slice(start + 1).findIndex((line) => {
    const depth = HEADING.exec(line)?.[1]?.length;
    return depth !== undefined && depth <= level;
  });
  return lines.slice(start, length < 0 ? undefined : start + 1 + length).join("\n").trim();
}

export { guidePath, readGuide, writeGuide, guideLine, guideData, guideHeadings, guideSection };
export type { GuideRecord };
