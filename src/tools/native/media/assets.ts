// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: assets (sektor narzędzi natywnych mediów Danaco Code).
// Odpowiedzialność: moduł zarządza katalogiem zasobów modeli wykorzystywanych przez narzędzia
//   mediów; wczytuje wykaz zasobów, wyznacza ścieżki plików oraz weryfikuje ich obecność, rozmiar
//   i skrót SHA-256 przed pierwszym użyciem danej funkcji.
// Zależności: klasa błędu ToolError z sektora rdzenia oraz moduły standardowe node:crypto,
//   node:fs i node:path.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../core/index.ts";
import bundledManifestData from "./assets/manifest.json" with { type: "json" };

/** Typ określa sposób przygotowania pliku zasobu z pliku źródłowego. */
type AssetBuild = "link" | "voice_model" | "voice_tokens";

/**
 * Interfejs opisuje pojedynczy zasób w wykazie. Pola określają identyfikator, funkcję, nazwę pliku,
 * oczekiwany rozmiar w bajtach, oczekiwany skrót SHA-256, źródło, licencję oraz sposób
 * przygotowania pliku zasobu.
 */
interface AssetEntry {
  id: string;
  /** Funkcja, której służy zasób: `ocr`, `speech`, `voice`. */
  group: string;
  file: string;
  bytes: number;
  sha256: string;
  source: string;
  license: string;
  build: AssetBuild;
  /** Pole zawiera skrót SHA-256 pliku pobieranego ze źródła, gdy zasób powstaje z niego przez budowę. */
  sourceSha256?: string;
  /** Pole zawiera skrót SHA-256 pliku konfiguracji głosu pobieranego obok modelu głosu. */
  configSha256?: string;
}

/**
 * Interfejs opisuje głos syntezy mowy. Pola określają identyfikator, etykietę, język, zasoby modelu i tokenów,
 * częstotliwość próbkowania oraz parametry sterujące barwą i tempem syntezowanej mowy.
 */
interface VoiceEntry {
  id: string;
  label: string;
  language: string;
  model: string;
  tokens: string;
  sampleRate: number;
  noiseScale: number;
  noiseW: number;
  lengthScale: number;
}

/**
 * Interfejs opisuje wykaz zasobów modeli. Pole version określa wersję formatu wykazu, pole assets listę zasobów,
 * a pole voices listę dostępnych głosów syntezy mowy.
 */
interface AssetManifest {
  version: number;
  assets: AssetEntry[];
  voices: VoiceEntry[];
}

/**
 * Interfejs opisuje stan pojedynczego zasobu na dysku. Pola określają identyfikator, funkcję, obecność pliku, jego
 * rzeczywisty rozmiar oraz rozmiar oczekiwany według wykazu.
 */
interface AssetStatus {
  id: string;
  group: string;
  present: boolean;
  bytes: number;
  expected: number;
}

/** Stała wskazuje domyślną ścieżkę pliku wykazu zasobów, rozwiązywaną względem katalogu modułu. */
const MANIFEST_PATH = join(import.meta.dir, "assets", "manifest.json");

/**
 * Tworzy błąd sygnalizujący niedostępność funkcji z powodu braku albo niezgodności zasobu.
 *
 * @param feature Nazwa funkcji, która nie może zostać uruchomiona.
 * @param reason Przyczyna niedostępności dołączana do komunikatu błędu.
 * @returns Błąd narzędzia o kodzie oznaczającym niedostępność backendu.
 */
function unavailable(feature: string, reason: string): ToolError {
  return new ToolError("backend_unavailable", "Moduł " + feature + " niedostępny: " + reason + ".", "Zasoby przygotowuje polecenie: bun native/media/assets/prepare.ts.");
}

/**
 * Wczytuje wykaz zasobów z pliku w formacie JSON, uzupełniając brakujące pola wartościami
 * domyślnymi.
 *
 * @param path Ścieżka pliku wykazu; domyślnie standardowa ścieżka wykazu zasobów.
 * @returns Wczytany wykaz zasobów.
 * @throws Error, gdy plik nie istnieje albo nie zawiera poprawnej treści JSON.
 */
function loadManifest(path: string = MANIFEST_PATH): AssetManifest {
  return normalizeManifest(JSON.parse(readFileSync(path, "utf8")) as Partial<AssetManifest>);
}

/**
 * Uzupełnia brakujące pola wykazu zasobów wartościami domyślnymi.
 *
 * @param parsed Wykaz zasobów w postaci odczytanej z formatu JSON.
 * @returns Kompletny wykaz zasobów.
 */
function normalizeManifest(parsed: Partial<AssetManifest>): AssetManifest {
  return { version: parsed.version ?? 1, assets: parsed.assets ?? [], voices: parsed.voices ?? [] };
}

/**
 * Zwraca wykaz zasobów zapisany w repozytorium. Wykaz jest importowany jako dane, więc znajduje się także
 * w skompilowanym pliku wykonywalnym, w którym katalog źródeł nie istnieje.
 *
 * @returns Wykaz zasobów dołączony do kodu.
 */
function bundledManifest(): AssetManifest {
  return normalizeManifest(bundledManifestData as unknown as Partial<AssetManifest>);
}

/**
 * Oblicza skrót SHA-256 treści pliku, czytając go strumieniowo, aby ograniczyć zużycie pamięci.
 *
 * @param path Bezwzględna ścieżka pliku.
 * @returns Skrót SHA-256 treści pliku w zapisie szesnastkowym.
 */
async function fileDigest(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path, { highWaterMark: 4 * 1024 * 1024 })) hash.update(chunk as Uint8Array);
  return hash.digest("hex");
}

/**
 * Klasa udostępnia położenie plików zasobów modeli oraz kontrolę ich rozmiaru
 * i skrótu przed pierwszym użyciem danej funkcji.
 *
 * Weryfikacja każdego zasobu wykonywana jest co najwyżej raz na proces, a jej wynik zostaje
 * zapamiętany. W trybie pełnym sprawdzany jest rozmiar oraz skrót SHA-256, a w trybie skróconym
 * wyłącznie rozmiar.
 */
class AssetStore {
  readonly dir: string;
  readonly manifest: AssetManifest;
  private readonly mode: "full" | "size";
  private readonly checked = new Map<string, Promise<void>>();

  constructor(dir: string, mode: "full" | "size" = "full", manifest: AssetManifest = bundledManifest()) {
    this.dir = dir;
    this.mode = mode;
    this.manifest = manifest;
  }

  /**
   * Zwraca opis zasobu o podanym identyfikatorze.
   *
   * @param id Identyfikator zasobu.
   * @returns Opis zasobu z wykazu.
   * @throws ToolError, gdy zasób o podanym identyfikatorze nie występuje w wykazie.
   */
  entry(id: string): AssetEntry {
    const found = this.manifest.assets.find((asset) => asset.id === id);
    if (found === undefined) throw unavailable(id, "zasób " + id + " nie występuje w wykazie zasobów");
    return found;
  }

  /**
   * Zwraca listę zasobów przypisanych do podanej funkcji.
   *
   * @param group Nazwa funkcji, do której przypisane są zasoby.
   * @returns Lista opisów zasobów należących do podanej funkcji.
   */
  group(group: string): AssetEntry[] {
    return this.manifest.assets.filter((asset) => asset.group === group);
  }

  /**
   * Zwraca bezwzględną ścieżkę pliku zasobu o podanym identyfikatorze.
   *
   * @param id Identyfikator zasobu.
   * @returns Bezwzględna ścieżka pliku zasobu.
   * @throws ToolError, gdy zasób o podanym identyfikatorze nie występuje w wykazie.
   */
  path(id: string): string {
    return join(this.dir, this.entry(id).file);
  }

  /**
   * Zwraca stan wszystkich zasobów z wykazu: ich obecność na dysku oraz rozmiar rzeczywisty
   * i oczekiwany.
   *
   * @returns Lista stanów zasobów.
   */
  status(): AssetStatus[] {
    return this.manifest.assets.map((asset) => {
      const path = join(this.dir, asset.file);
      const present = existsSync(path);
      return { id: asset.id, group: asset.group, present, bytes: present ? statSync(path).size : 0, expected: asset.bytes };
    });
  }

  /**
   * Zapewnia dostępność wskazanych zasobów, wykonując ich weryfikację co najwyżej raz na proces.
   *
   * @param feature Nazwa funkcji wymagającej zasobów, dołączana do komunikatów błędu.
   * @param ids Identyfikatory wymaganych zasobów.
   * @returns Brak wartości po pomyślnej weryfikacji wszystkich zasobów.
   * @throws ToolError, gdy któryś z zasobów jest nieobecny albo niezgodny z wykazem.
   */
  async require(feature: string, ids: readonly string[]): Promise<void> {
    for (const id of ids) {
      let pending = this.checked.get(id);
      if (pending === undefined) {
        pending = this.verify(feature, id);
        this.checked.set(id, pending);
        pending.catch(() => this.checked.delete(id));
      }
      await pending;
    }
  }

  /**
   * Weryfikuje pojedynczy zasób: jego obecność, rozmiar oraz, w trybie pełnym, skrót SHA-256.
   *
   * @param feature Nazwa funkcji wymagającej zasobu, dołączana do komunikatów błędu.
   * @param id Identyfikator weryfikowanego zasobu.
   * @returns Brak wartości po pomyślnej weryfikacji.
   * @throws ToolError, gdy zasób jest nieobecny albo niezgodny z wykazem.
   */
  private async verify(feature: string, id: string): Promise<void> {
    const asset = this.manifest.assets.find((item) => item.id === id);
    if (asset === undefined) throw unavailable(feature, "zasób " + id + " nie występuje w wykazie zasobów");
    const path = join(this.dir, asset.file);
    if (!existsSync(path)) throw unavailable(feature, "brak pliku zasobu " + asset.file);
    const size = statSync(path).size;
    if (size !== asset.bytes) throw unavailable(feature, "zasób " + asset.file + " ma rozmiar " + size + " zamiast " + asset.bytes);
    if (this.mode === "full" && (await fileDigest(path)) !== asset.sha256) throw unavailable(feature, "zasób " + asset.file + " ma inny skrót SHA-256 niż wykaz zasobów");
  }
}

export { MANIFEST_PATH, AssetStore, bundledManifest, fileDigest, loadManifest, unavailable };
export type { AssetBuild, AssetEntry, AssetManifest, AssetStatus, VoiceEntry };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
