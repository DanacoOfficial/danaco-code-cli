// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Polecenia sterujące zmieniają stan sesji za pośrednictwem efektu zwracanego hostowi. Same nie
// dotykają rdzenia Code CLI, ponieważ sposób wykonania zależy od trybu uruchomienia.

import { EXTERNAL_PERMISSION_MODES, parseExternalMode } from "../../permissions/modes.ts";
import type { Command } from "../types.ts";

const clear: Command = {
  name: "clear",
  aliases: ["new"],
  description: "Rozpoczyna nową sesję z pustym kontekstem; poprzednia zostaje na dysku.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Rozpoczęto nową sesję.", effect: { kind: "clear" } }),
};

const compact: Command = {
  name: "compact",
  aliases: [],
  description: "Streszcza bieżącą rozmowę i skraca kontekst; tekst po poleceniu wskazuje, na czym skupić streszczenie.",
  argumentHint: "[instrukcje streszczenia]",
  kind: "local",
  run: (args) => ({ text: "Kontekst zostanie streszczony.", effect: { kind: "compact", instructions: args.trim() } }),
};

const model: Command = {
  name: "model",
  aliases: [],
  description: "Pokazuje model sesji albo ustawia nowy po podaniu oznaczenia.",
  argumentHint: "[oznaczenie modelu]",
  kind: "local",
  run: (args, ctx) => {
    if (args === "") {
      const list = ctx.models.map((entry) => entry.code + " (" + entry.label + ")").join(", ");
      return { text: "Model: " + (ctx.model || "—") + ". Dostępne: " + (list || "—") + "." };
    }
    const known = ctx.models.some((entry) => entry.code === args);
    if (!known) return { text: "Nieznane oznaczenie modelu: " + args + "." };
    return { text: "Zmieniono model na " + args + ".", effect: { kind: "setModel", model: args } };
  },
};

const permissions: Command = {
  name: "permissions",
  aliases: ["permission"],
  description: "Pokazuje tryb uprawnień albo ustawia nowy po podaniu nazwy; zapis manual oznacza default.",
  argumentHint: "[tryb]",
  kind: "local",
  run: (args, ctx) => {
    if (args === "") return { text: "Tryb uprawnień: " + (ctx.permissionMode || "—") + ". Dostępne: " + EXTERNAL_PERMISSION_MODES.join(", ") + "." };
    const mode = parseExternalMode(args);
    if (mode === undefined) return { text: "Nieznany tryb uprawnień: " + args + "." };
    return { text: "Tryb uprawnień: " + mode + " (o ile jest dostępny w tej sesji).", effect: { kind: "setPermissionMode", mode } };
  },
};

const resume: Command = {
  name: "resume",
  aliases: [],
  description: "Wznawia zapisaną sesję o podanym identyfikatorze.",
  argumentHint: "<identyfikator sesji>",
  kind: "local",
  run: (args) => {
    if (args === "") return { text: "Podaj identyfikator sesji do wznowienia." };
    return { text: "Wznawianie sesji " + args + ".", effect: { kind: "resume", sessionId: args } };
  },
};

const config: Command = {
  name: "config",
  aliases: [],
  description: "Otwiera konfigurację Danaco Code.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Otwieranie konfiguracji.", effect: { kind: "openConfig" } }),
};

const exitCommand: Command = {
  name: "exit",
  aliases: ["quit"],
  description: "Kończy sesję.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Kończenie sesji.", effect: { kind: "quit" } }),
};

function controlCommands(): Command[] {
  return [clear, compact, model, permissions, resume, config, exitCommand];
}

export { controlCommands };
