// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: provisioning/manifest.
// Odpowiedzialność: opisuje i waliduje listę obowiązkowych komponentów (identyfikator, wersja,
//   suma kontrolna, rozmiar, cel, opcjonalny podpis) oraz udostępnia odczyt manifestu z
//   konfigurowalnego źródła: wartości wbudowanej, pliku lokalnego lub zasobu HTTPS.
// Zależności: crypto/index (algorytmy skrótu i podpisu), provisioning/errors, provisioning/source.
// Autor: Danaco Official — Danaco Agent.
// Licencja: licencja własnościowa Danaco.

import { isDigestAlgorithm, SIGNATURE_ALGORITHMS } from "../crypto/index.ts";
import type { DigestAlgorithm, SignatureAlgorithm } from "../crypto/index.ts";
import { ManifestError } from "./errors.ts";
import type { ProvisioningConfig } from "./source.ts";

/**
 * Suma kontrolna artefaktu komponentu: wybrany algorytm skrótu oraz jego wartość szesnastkowa.
 */
interface ComponentChecksum {
  readonly algorithm: DigestAlgorithm;
  readonly value: string;
}

/**
 * Opis pojedynczego obowiązkowego komponentu dociąganego w trakcie instalacji. Komponent nie ma
 * trybu obniżonej jakości: jego brak zawsze skutkuje dociągnięciem, nigdy wyłączeniem narzędzia.
 */
interface RequiredComponent {
  readonly id: string;
  readonly version: string;
  readonly purpose: string;
  readonly sizeBytes: number;
  readonly checksum: ComponentChecksum;
  readonly fileName?: string;
  readonly signature?: string;
  readonly signatureAlgorithm?: SignatureAlgorithm;
  readonly signatureKeyId?: string;
}

/**
 * Manifest obowiązkowych komponentów wymaganych przez instalację produktu.
 */
interface ProvisioningManifest {
  readonly components: readonly RequiredComponent[];
}

/**
 * Zależności wejścia-wyjścia odczytu manifestu. Rozdzielenie pozwala odczytać manifest z pliku
 * lub zasobu sieciowego bez wiązania modułu z konkretną implementacją transportu.
 */
interface ManifestSourceDeps {
  readonly readFile: (path: string) => Promise<string>;
  readonly fetchText: (url: string) => Promise<string>;
}

function asRecord(value: unknown, context: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ManifestError(`${context} musi być obiektem`);
  }
  return value as Record<string, unknown>;
}

function requireString(record: Record<string, unknown>, key: string, context: string): string {
  const value = record[key];
  if (typeof value !== "string" || value.trim() === "") {
    throw new ManifestError(`pole ${key} w ${context} musi być niepustym napisem`);
  }
  return value;
}

function optionalString(record: Record<string, unknown>, key: string, context: string): string | undefined {
  const value = record[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.trim() === "") {
    throw new ManifestError(`pole ${key} w ${context} musi być niepustym napisem, gdy jest obecne`);
  }
  return value;
}

function requirePositiveInteger(record: Record<string, unknown>, key: string, context: string): number {
  const value = record[key];
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new ManifestError(`pole ${key} w ${context} musi być nieujemną liczbą całkowitą`);
  }
  return value;
}

function parseChecksum(value: unknown, context: string): ComponentChecksum {
  const record = asRecord(value, `${context}.checksum`);
  const algorithm = requireString(record, "algorithm", `${context}.checksum`).toLowerCase().trim();
  if (!isDigestAlgorithm(algorithm)) {
    throw new ManifestError(`algorytm sumy kontrolnej w ${context} jest nieobsługiwany: ${algorithm}`);
  }
  const hexValue = requireString(record, "value", `${context}.checksum`).toLowerCase().trim();
  if (!/^[0-9a-f]+$/.test(hexValue)) {
    throw new ManifestError(`wartość sumy kontrolnej w ${context} musi być zapisem szesnastkowym`);
  }
  return { algorithm, value: hexValue };
}

function parseSignatureAlgorithm(value: string, context: string): SignatureAlgorithm {
  const lower = value.toLowerCase().trim();
  if (!(SIGNATURE_ALGORITHMS as readonly string[]).includes(lower)) {
    throw new ManifestError(`algorytm podpisu w ${context} jest nieobsługiwany: ${value}`);
  }
  return lower as SignatureAlgorithm;
}

function parseComponent(value: unknown, index: number): RequiredComponent {
  const context = `components[${index}]`;
  const record = asRecord(value, context);
  const signatureAlgorithmRaw = optionalString(record, "signatureAlgorithm", context);
  const base: RequiredComponent = {
    id: requireString(record, "id", context),
    version: requireString(record, "version", context),
    purpose: requireString(record, "purpose", context),
    sizeBytes: requirePositiveInteger(record, "sizeBytes", context),
    checksum: parseChecksum(record["checksum"], context),
  };
  const fileName = optionalString(record, "fileName", context);
  const signature = optionalString(record, "signature", context);
  const signatureKeyId = optionalString(record, "signatureKeyId", context);
  return {
    ...base,
    ...(fileName !== undefined ? { fileName } : {}),
    ...(signature !== undefined ? { signature } : {}),
    ...(signatureAlgorithmRaw !== undefined ? { signatureAlgorithm: parseSignatureAlgorithm(signatureAlgorithmRaw, context) } : {}),
    ...(signatureKeyId !== undefined ? { signatureKeyId } : {}),
  };
}

/**
 * Waliduje i normalizuje nieznaną strukturę do manifestu obowiązkowych komponentów.
 *
 * @param value Zdeserializowana struktura manifestu, zwykle wynik parsowania JSON.
 * @returns Zweryfikowany manifest z listą komponentów w niezmiennym kształcie.
 * @throws {@link ManifestError} Gdy struktura nie jest obiektem, lista komponentów jest pusta,
 *   występują powtórzone identyfikatory lub dowolne pole narusza regułę typu.
 */
function parseManifest(value: unknown): ProvisioningManifest {
  const record = asRecord(value, "manifest");
  const components = record["components"];
  if (!Array.isArray(components) || components.length === 0) {
    throw new ManifestError("manifest musi zawierać niepustą listę components");
  }
  const parsed = components.map((component, index) => parseComponent(component, index));
  const seen = new Set<string>();
  for (const component of parsed) {
    if (seen.has(component.id)) {
      throw new ManifestError(`manifest zawiera powtórzony identyfikator komponentu: ${component.id}`);
    }
    seen.add(component.id);
  }
  return { components: parsed };
}

/**
 * Wyznacza nazwę pliku artefaktu komponentu stosowaną w adresie źródłowym oraz w składzie lokalnym.
 *
 * @param component Opis komponentu, dla którego ustalana jest nazwa pliku.
 * @returns Jawnie podaną nazwę pliku albo nazwę domyślną złożoną z identyfikatora i wersji.
 */
function componentFileName(component: RequiredComponent): string {
  return component.fileName ?? `${component.id}-${component.version}.bin`;
}

/**
 * Parsuje tekst manifestu zaopatrzenia i waliduje jego strukturę; zgłasza błąd dla niepoprawnego
 * JSON albo niezgodnej struktury.
 */
function parseManifestText(text: string): ProvisioningManifest {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (cause) {
    throw new ManifestError("treść manifestu nie jest poprawnym dokumentem JSON", { cause });
  }
  return parseManifest(value);
}

/**
 * Odczytuje manifest obowiązkowych komponentów ze źródła wskazanego konfiguracją. Pierwszeństwo ma
 * treść wbudowana, następnie plik lokalny, a na końcu zasób HTTPS; przy braku wszystkich źródeł
 * zgłaszany jest błąd, ponieważ krok provisioningu jest obowiązkowy.
 *
 * @param config Rozwiązana konfiguracja sektora provisioningu.
 * @param deps Zależności odczytu pliku oraz pobrania treści ze źródła sieciowego.
 * @returns Zweryfikowany manifest obowiązkowych komponentów.
 * @throws {@link ManifestError} Gdy nie skonfigurowano żadnego źródła manifestu albo treść źródła
 *   jest nieprawidłowa.
 */
async function loadManifest(config: ProvisioningConfig, deps: ManifestSourceDeps): Promise<ProvisioningManifest> {
  if (config.manifestInline !== undefined) return parseManifestText(config.manifestInline);
  if (config.manifestPath !== undefined) return parseManifestText(await deps.readFile(config.manifestPath));
  if (config.manifestUrl !== undefined) return parseManifestText(await deps.fetchText(config.manifestUrl));
  throw new ManifestError("brak skonfigurowanego źródła manifestu komponentów");
}

export { parseManifest, parseManifestText, componentFileName, loadManifest };
export type { ComponentChecksum, RequiredComponent, ProvisioningManifest, ManifestSourceDeps };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
