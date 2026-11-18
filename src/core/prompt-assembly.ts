// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł składania promptu. Odpowiada za sekcje konfiguracji systemowej z przypisaniem do segmentów
// cache T0/T1/T2, epokę unieważnień z przyczyną, marker granicy części dynamicznej oraz złożenie
// promptu na część stabilną (z hashem bajtowym) i dynamiczną.

import { createHash } from "node:crypto";
import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { CoreConfig } from "./keys.ts";
import type { EnvelopedEvent } from "./event.ts";
import type { ContentBlob, StateStore, StoreCommand, StoreEvent, ViewModel } from "./store.ts";
import { HEALTH_OK, violations } from "./store.ts";

// --- Marker granicy i typy sekcji ---
/**
 * Marker rozdzielający stabilną część promptu od dynamicznej; wszystko przed nim musi być bajtowo
 * stabilne między żądaniami, żeby prefiks cache nie został unieważniony.
 */
const SYSTEM_PROMPT_DYNAMIC_BOUNDARY = "__SYSTEM_PROMPT_DYNAMIC_BOUNDARY__";

/** Segment cache, do którego należy sekcja: T0 niezmienne, T1 pół-stabilne, T2 zmienne. */
type PromptSegment = "T0" | "T1" | "T2";

/**
 * Przyczyna unieważnienia złożonego promptu: dowolna nazwa jak w pierwowzorze (domyślnie `other`);
 * typowe nazwy są w `REASONS`.
 */
type InvalidationReason = string;

/** Jedna sekcja promptu: treść, szacunek tokenów, segment i czy jest stabilna między żądaniami. */
interface PromptSection {
  readonly text: string;
  readonly tokens: number;
  readonly segment: PromptSegment;
  readonly stable: boolean;
}

/** Stan składania: sekcje w kolejności dodania, epoka unieważnień i ostatnia przyczyna. */
interface PromptAssemblyState {
  readonly sections: Readonly<Record<string, PromptSection>>;
  readonly order: readonly string[];
  readonly epoch: number;
  readonly lastInvalidationReason: InvalidationReason | undefined;
}

// --- Zdarzenia i komendy ---
/** Zdarzenia zmian sekcji i unieważnień. */
type PromptEvent =
  | (StoreEvent<{ name: string; section: PromptSection }> & { type: "prompt.section.recorded" })
  | (StoreEvent<{ name: string }> & { type: "prompt.section.forgotten" })
  | (StoreEvent<null> & { type: "prompt.sections.cleared" })
  | (StoreEvent<{ reason: InvalidationReason }> & { type: "prompt.invalidated" });

/** Komendy rejestrowania sekcji i unieważniania promptu. */
type PromptCommand =
  | (StoreCommand<{ name: string; section: PromptSection }> & { type: "prompt.recordSection" })
  | (StoreCommand<{ name: string }> & { type: "prompt.forgetSection" })
  | (StoreCommand<{ reason?: InvalidationReason } | null> & { type: "prompt.forgetAll" })
  | (StoreCommand<{ reason?: InvalidationReason }> & { type: "prompt.invalidate" });

/** Model widoku: lista sekcji z segmentami, epoka, hash części stabilnej i tokeny per segment. */
interface PromptAssemblyView extends ViewModel {
  readonly kind: "prompt-assembly";
  readonly epoch: number;
  readonly lastInvalidationReason: InvalidationReason | undefined;
  readonly sections: readonly (PromptSection & { name: string })[];
  readonly stableHash: string;
  readonly tokensBySegment: Readonly<Record<PromptSegment, number>>;
}

/** Wynik złożenia promptu: część stabilna, dynamiczna, hash i tokeny per segment. */
interface AssembledPrompt {
  readonly stablePart: string;
  readonly dynamicPart: string;
  readonly stableHash: string;
  readonly tokensBySegment: Readonly<Record<PromptSegment, number>>;
}

const SEGMENTS: readonly PromptSegment[] = ["T0", "T1", "T2"];
const REASONS: readonly InvalidationReason[] = ["compaction", "settings", "tools", "model", "skills", "other"];

/** Przyczyna przyjmowana, gdy unieważnienie jej nie podaje (wartość pierwowzoru). */
const DEFAULT_INVALIDATION_REASON: InvalidationReason = "other";

// --- Złożenie promptu ---
/** Hash SHA-256 (hex) treści; identyczna treść daje identyczny hash. */
function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * Składa sekcje w kolejności rejestracji: sekcje stabilne tworzą część stabilną, pozostałe część
 * dynamiczną za markerem. Pusta część dynamiczna nie dodaje markera.
 */
function assemble(state: PromptAssemblyState): AssembledPrompt {
  const stable: string[] = [];
  const dynamic: string[] = [];
  const tokensBySegment: Record<PromptSegment, number> = { T0: 0, T1: 0, T2: 0 };
  for (const name of state.order) {
    const section = state.sections[name];
    if (!section) continue;
    tokensBySegment[section.segment] += section.tokens;
    (section.stable ? stable : dynamic).push(section.text);
  }
  const stablePart = stable.join("\n\n");
  const dynamicPart = dynamic.length === 0 ? "" : `${SYSTEM_PROMPT_DYNAMIC_BOUNDARY}\n${dynamic.join("\n\n")}`;
  return { stablePart, dynamicPart, stableHash: sha256(stablePart), tokensBySegment };
}

const INITIAL: PromptAssemblyState = { sections: {}, order: [], epoch: 0, lastInvalidationReason: undefined };

// --- Store składania promptu ---
/** Store „prompt-assembly”: sekcje, epoka i unieważnienia jako czyste zdarzenia. */
const promptAssemblyStore: StateStore<PromptAssemblyState, PromptEvent, PromptCommand, PromptAssemblyView> = {
  id: "prompt-assembly",
  schemaVersion: 1,

  init(): PromptAssemblyState {
    return INITIAL;
  },

  reduce(state: PromptAssemblyState, event: EnvelopedEvent): PromptAssemblyState {
    switch (event.type) {
      case "prompt.section.recorded": {
        const { name, section } = event.payload as { name: string; section: PromptSection };
        const order = state.order.includes(name) ? state.order : [...state.order, name];
        return { ...state, sections: { ...state.sections, [name]: section }, order };
      }
      case "prompt.section.forgotten": {
        const { name } = event.payload as { name: string };
        const { [name]: _removed, ...sections } = state.sections;
        return { ...state, sections, order: state.order.filter((entry) => entry !== name) };
      }
      case "prompt.sections.cleared":
        return { ...state, sections: {}, order: [] };
      case "prompt.invalidated":
        return { ...state, epoch: state.epoch + 1, lastInvalidationReason: (event.payload as { reason: InvalidationReason }).reason };
      default:
        return state;
    }
  },

  apply(state: PromptAssemblyState, command: PromptCommand): Result<readonly PromptEvent[], Error> {
    switch (command.type) {
      case "prompt.recordSection": {
        const { name, section } = command.payload;
        if (name === "") return err(new Error("section name must not be empty"));
        if (!(section.tokens >= 0)) return err(new Error("section tokens must be >= 0"));
        if (!SEGMENTS.includes(section.segment)) return err(new Error("section segment must be T0, T1 or T2"));
        return ok([{ type: "prompt.section.recorded", payload: { name, section } }]);
      }
      case "prompt.forgetSection":
        if (!(command.payload.name in state.sections)) return err(new Error(`unknown section: ${command.payload.name}`));
        return ok([{ type: "prompt.section.forgotten", payload: { name: command.payload.name } }]);
      case "prompt.forgetAll": {
        const reason = command.payload?.reason;
        if (reason === undefined) return ok([{ type: "prompt.sections.cleared", payload: null }]);
        return ok([
          { type: "prompt.sections.cleared", payload: null },
          { type: "prompt.invalidated", payload: { reason } },
        ]);
      }
      case "prompt.invalidate":
        return ok([{ type: "prompt.invalidated", payload: { reason: command.payload.reason ?? DEFAULT_INVALIDATION_REASON } }]);
    }
  },

  selectView(state: PromptAssemblyState, _config: CoreConfig, seq: number): PromptAssemblyView {
    const assembled = assemble(state);
    return {
      kind: "prompt-assembly",
      title: "System prompt sections",
      updatedSeq: seq,
      epoch: state.epoch,
      lastInvalidationReason: state.lastInvalidationReason,
      sections: state.order.flatMap((name) => (state.sections[name] ? [{ name, ...state.sections[name] }] : [])),
      stableHash: assembled.stableHash,
      tokensBySegment: assembled.tokensBySegment,
    };
  },

  snapshot(state: PromptAssemblyState): ContentBlob {
    return { schemaVersion: 1, data: state };
  },

  restore(blob: ContentBlob): PromptAssemblyState {
    return blob.data as PromptAssemblyState;
  },

  invariants(state: PromptAssemblyState) {
    const list: string[] = [];
    for (const name of state.order) if (!state.sections[name]) list.push(`ordered section missing: ${name}`);
    if (new Set(state.order).size !== state.order.length) list.push("duplicate section in order");
    return violations(list);
  },

  healthProbe() {
    return HEALTH_OK;
  },
};

export { promptAssemblyStore, assemble, sha256, SYSTEM_PROMPT_DYNAMIC_BOUNDARY };
export type { PromptSegment, InvalidationReason, PromptSection, PromptAssemblyState, PromptEvent, PromptCommand, PromptAssemblyView, AssembledPrompt };
