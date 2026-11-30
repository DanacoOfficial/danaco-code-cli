// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: components/target.
// Odpowiedzialność: wyznacza cel komponentów, czyli parę system i architektura, dla której plik wykonywalny
//   zawiera komponenty. Moduł zna pięć obsługiwanych celów i przekłada na nie cele kompilacji środowiska Bun
//   oraz parę systemu i architektury procesu.
// Zależności: brak; moduł używa wyłącznie wartości przekazanych w argumentach i globalnego obiektu procesu.
// Autor: Danaco Official — Danaco Agent.
// Licencja: licencja własnościowa Danaco.

/** Lista obsługiwanych celów komponentów w postaci `system-architektura`. */
const COMPONENT_TARGETS = ["linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64", "windows-x64"] as const;

/** Typ opisuje cel komponentów, który należy do listy obsługiwanych celów. */
type ComponentTarget = (typeof COMPONENT_TARGETS)[number];

/**
 * Sprawdza, czy napis jest obsługiwanym celem komponentów.
 *
 * @param value Sprawdzany napis.
 * @returns Prawda, gdy napis jest jednym z obsługiwanych celów.
 */
function isComponentTarget(value: string): value is ComponentTarget {
  return (COMPONENT_TARGETS as readonly string[]).includes(value);
}

/**
 * Wyznacza cel komponentów dla pary systemu i architektury procesu.
 *
 * @param platform Nazwa systemu zwracana przez środowisko uruchomieniowe; domyślnie system bieżącego procesu.
 * @param arch Nazwa architektury zwracana przez środowisko uruchomieniowe; domyślnie architektura bieżącego procesu.
 * @returns Cel komponentów albo `undefined`, gdy para nie jest obsługiwana.
 */
function currentComponentTarget(platform: string = process.platform, arch: string = process.arch): ComponentTarget | undefined {
  const system = platform === "win32" ? "windows" : platform;
  const candidate = `${system}-${arch}`;
  return isComponentTarget(candidate) ? candidate : undefined;
}

/**
 * Przekłada cel kompilacji środowiska Bun na cel komponentów.
 *
 * @param bunTarget Cel kompilacji w postaci `bun-system-architektura`, na przykład `bun-linux-x64`.
 * @returns Cel komponentów albo `undefined`, gdy cel kompilacji nie jest obsługiwany.
 */
function componentTargetOfBun(bunTarget: string): ComponentTarget | undefined {
  const candidate = bunTarget.replace(/^bun-/, "").replace(/-(baseline|modern|musl)$/, "");
  return isComponentTarget(candidate) ? candidate : undefined;
}

export { COMPONENT_TARGETS, componentTargetOfBun, currentComponentTarget, isComponentTarget };
export type { ComponentTarget };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
