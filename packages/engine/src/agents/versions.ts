// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/versions.ts
// Responsibility:   moduł porównuje wersje Code CLI stosowane przez nadzorcę oraz proces roboczy, wyprowadzając kanał i czas budowania z numeru wersji oraz porównując wersje semantyczne.
// Dependencies:     brak zależności zewnętrznych.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/** Rozpoznawane kanały budowania wersji. */
const BUILD_CHANNELS: readonly string[] = ["dev", "engine", "aot"];

/** Stempel budowania: kanał, data (osiem cyfr) i czas (sześć cyfr) po literze `t`. */
const BUILD_STAMP = new RegExp(
  "-(?:" + BUILD_CHANNELS.join("|") + ")\\.(\\d{8})\\.t(\\d{6})(?:\\.|$)",
  "g",
);

/**
 * Ustala kanał budowania zawarty w numerze wersji.
 *
 * @param version Numer wersji podlegający analizie.
 * @returns Nazwa kanału budowania albo wartość null, gdy numer wersji nie zawiera kanału.
 */
function buildChannel(version: string): string | null {
  return BUILD_CHANNELS.find((channel) => version.includes("-" + channel + ".")) ?? null;
}

/**
 * Ustala, czy numer wersji opisuje budowanie kanałowe.
 *
 * @param version Numer wersji podlegający analizie.
 * @returns Wartość prawdziwa, gdy numer wersji zawiera kanał budowania; w przeciwnym razie fałszywa.
 */
function isChannelBuild(version: string): boolean {
  return buildChannel(version) !== null;
}

/**
 * Wyprowadza czas budowania ze stempla zawartego w numerze wersji.
 *
 * @param version Numer wersji zawierający stempel budowania.
 * @returns Czas budowania w milisekundach albo wartość null, gdy numer wersji nie zawiera poprawnego stempla.
 */
function buildStampMs(version: string): number | null {
  let last: RegExpMatchArray | undefined;
  for (const match of version.matchAll(BUILD_STAMP)) last = match;
  const date = last?.[1];
  const time = last?.[2];
  if (!date || !time) return null;
  const stamp = Date.UTC(
    Number(date.slice(0, 4)),
    Number(date.slice(4, 6)) - 1,
    Number(date.slice(6, 8)),
    Number(time.slice(0, 2)),
    Number(time.slice(2, 4)),
    Number(time.slice(4, 6)),
  );
  const rendered = new Date(stamp).toISOString().slice(0, 19).replace(/[-:]/g, "");
  return rendered.replace("T", "t") === date + "t" + time ? stamp : null;
}

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/** Rozłożona wersja semantyczna: część główna oraz lista oznaczeń przedwydaniowych. */
interface Semver {
  core: [number, number, number];
  pre: string[];
}

/**
 * Rozkłada numer wersji semantycznej na część główną oraz oznaczenia przedwydaniowe.
 *
 * @param version Numer wersji semantycznej.
 * @returns Rozłożona wersja semantyczna albo wartość null, gdy numer nie jest poprawną wersją semantyczną.
 */
function parseSemver(version: string): Semver | null {
  const match = SEMVER.exec(version.trim());
  if (!match) return null;
  const core: [number, number, number] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return { core, pre: match[4] ? match[4].split(".") : [] };
}

function comparePreId(left: string, right: string): number {
  const leftNumeric = /^\d+$/.test(left);
  const rightNumeric = /^\d+$/.test(right);
  if (leftNumeric && rightNumeric) return Math.sign(Number(left) - Number(right));
  if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1;
  return left === right ? 0 : left < right ? -1 : 1;
}

function comparePre(left: string[], right: string[]): number {
  if (left.length === 0 || right.length === 0) return Math.sign(right.length - left.length);
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    const order = comparePreId(left[index] ?? "", right[index] ?? "");
    if (order !== 0) return order;
  }
  return Math.sign(left.length - right.length);
}

/**
 * Porównuje dwie wersje semantyczne według części głównej oraz oznaczeń przedwydaniowych.
 *
 * @param left Pierwsza wersja semantyczna.
 * @param right Druga wersja semantyczna.
 * @returns Wartość ujemna, zero albo dodatnia, gdy pierwsza wersja jest odpowiednio wcześniejsza,
 *   równa albo późniejsza niż druga.
 */
function compareSemver(left: Semver, right: Semver): number {
  for (let index = 0; index < 3; index++) {
    const order = Math.sign((left.core[index] ?? 0) - (right.core[index] ?? 0));
    if (order !== 0) return order;
  }
  return comparePre(left.pre, right.pre);
}

/**
 * Ustala, czy proces roboczy i nadzorca należą do różnych kanałów budowania. Brak wersji procesu
 * roboczego lub wydanie bez kanału po którejkolwiek stronie daje wartość fałszywą.
 *
 * @param worker Numer wersji procesu roboczego albo wartość niezdefiniowana.
 * @param daemon Numer wersji nadzorcy.
 * @returns Wartość prawdziwa, gdy obie strony mają kanały budowania i kanały te są różne.
 */
function isOtherChannel(worker: string | undefined, daemon: string): boolean {
  if (!worker) return false;
  const workerChannel = buildChannel(worker);
  const daemonChannel = buildChannel(daemon);
  return workerChannel !== null && daemonChannel !== null && workerChannel !== daemonChannel;
}

/**
 * Ustala, czy wersja procesu roboczego jest nowsza niż wersja nadzorcy. Dwa budowania ze stemplem
 * są porównywane czasem budowania w obrębie jednego kanału; budowanie bez stempla nigdy nie jest
 * nowsze, a wydania są porównywane jako wersje semantyczne.
 *
 * @param worker Numer wersji procesu roboczego.
 * @param daemon Numer wersji nadzorcy.
 * @returns Wartość prawdziwa, gdy wersja procesu roboczego jest nowsza niż wersja nadzorcy.
 */
function isNewerVersion(worker: string, daemon: string): boolean {
  const workerStamp = buildStampMs(worker);
  const daemonStamp = buildStampMs(daemon);
  if (workerStamp !== null && daemonStamp !== null) {
    return buildChannel(worker) === buildChannel(daemon) && workerStamp > daemonStamp;
  }
  if (isChannelBuild(worker) || isChannelBuild(daemon)) return false;
  const left = parseSemver(worker);
  const right = parseSemver(daemon);
  return left !== null && right !== null && compareSemver(left, right) > 0;
}

/** Próg wersji: numer wydania oraz czas zatwierdzenia w milisekundach. */
interface VersionGate {
  release: string;
  commitMs: number;
}

/**
 * Ustala, czy wersja procesu roboczego osiąga co najmniej próg wersji. Wersja równa wersji nadzorcy
 * zawsze osiąga próg; budowanie ze stemplem porównywane jest czasem zatwierdzenia, a wydanie numerem
 * wydania progu; budowanie bez stempla progu nie osiąga.
 *
 * @param worker Numer wersji procesu roboczego albo wartość niezdefiniowana.
 * @param gate Próg wersji z numerem wydania oraz czasem zatwierdzenia.
 * @param daemon Numer wersji nadzorcy.
 * @returns Wartość prawdziwa, gdy wersja procesu roboczego osiąga co najmniej próg wersji.
 */
function versionAtLeast(worker: string | undefined, gate: VersionGate, daemon: string): boolean {
  if (!worker) return false;
  if (worker === daemon) return true;
  const stamp = buildStampMs(worker);
  if (stamp !== null) return stamp >= gate.commitMs;
  if (isChannelBuild(worker)) return false;
  const left = parseSemver(worker);
  const right = parseSemver(gate.release);
  return left !== null && right !== null && compareSemver(left, right) >= 0;
}

export {
  BUILD_CHANNELS,
  buildChannel,
  isChannelBuild,
  buildStampMs,
  parseSemver,
  compareSemver,
  isOtherChannel,
  isNewerVersion,
  versionAtLeast,
};
export type { Semver, VersionGate };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
