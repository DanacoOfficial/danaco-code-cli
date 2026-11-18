// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł porównań wersji silnika. Odpowiada za rozpoznanie kanału builda i stempla czasu zapisanych
// w numerze wersji oraz za trzy porównania używane przez nadzorcę workerów: czy worker jest nowszy
// od nadzorcy, czy pochodzi z innego kanału i czy jego wersja osiąga wskazany próg.

// --- Kanał i stempel builda ---
/** Kanały builda rozpoznawane w numerze wersji po przyrostku `-<kanał>.`. */
const BUILD_CHANNELS: readonly string[] = ["dev", "engine", "aot"];

/** Wzorzec stempla builda: kanał, data w ośmiu cyfrach i czas w sześciu cyfrach po literze `t`. */
const BUILD_STAMP = new RegExp(
  "-(?:" + BUILD_CHANNELS.join("|") + ")\\.(\\d{8})\\.t(\\d{6})(?:\\.|$)",
  "g",
);

/** Zwraca kanał builda zapisany w wersji albo `null`, gdy wersja jest wydaniem bez kanału. */
function buildChannel(version: string): string | null {
  return BUILD_CHANNELS.find((channel) => version.includes("-" + channel + ".")) ?? null;
}

/** Zwraca, czy wersja pochodzi z kanału builda, a nie z wydania. */
function isChannelBuild(version: string): boolean {
  return buildChannel(version) !== null;
}

/**
 * Zwraca czas builda w milisekundach odczytany z ostatniego stempla w wersji. Stempel, który nie
 * jest poprawną datą kalendarzową, daje `null`, tak samo jak brak stempla.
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

// --- Wersja semantyczna ---
/** Wzorzec wersji semantycznej: trzy liczby, opcjonalny człon przedpremierowy i metadane. */
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/** Rozłożona wersja semantyczna: trzy liczby i identyfikatory członu przedpremierowego. */
interface Semver {
  core: [number, number, number];
  pre: string[];
}

/** Rozkłada wersję semantyczną; zwraca `null`, gdy napis nie jest poprawną wersją. */
function parseSemver(version: string): Semver | null {
  const match = SEMVER.exec(version.trim());
  if (!match) return null;
  const core: [number, number, number] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return { core, pre: match[4] ? match[4].split(".") : [] };
}

/** Porównuje dwa identyfikatory przedpremierowe: liczbowe liczbowo i przed tekstowymi. */
function comparePreId(left: string, right: string): number {
  const leftNumeric = /^\d+$/.test(left);
  const rightNumeric = /^\d+$/.test(right);
  if (leftNumeric && rightNumeric) return Math.sign(Number(left) - Number(right));
  if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1;
  return left === right ? 0 : left < right ? -1 : 1;
}

/** Porównuje człony przedpremierowe; wersja bez członu jest wyższa od wersji z członem. */
function comparePre(left: string[], right: string[]): number {
  if (left.length === 0 || right.length === 0) return Math.sign(right.length - left.length);
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    const order = comparePreId(left[index] ?? "", right[index] ?? "");
    if (order !== 0) return order;
  }
  return Math.sign(left.length - right.length);
}

/** Porównuje dwie rozłożone wersje semantyczne; wynik ujemny, zero albo dodatni. */
function compareSemver(left: Semver, right: Semver): number {
  for (let index = 0; index < 3; index++) {
    const order = Math.sign((left.core[index] ?? 0) - (right.core[index] ?? 0));
    if (order !== 0) return order;
  }
  return comparePre(left.pre, right.pre);
}

// --- Porównania używane przez nadzorcę ---
/**
 * Zwraca, czy wersja workera pochodzi z innego kanału builda niż wersja nadzorcy. Brak wersji
 * workera albo wydanie bez kanału po którejkolwiek stronie daje `false`.
 */
function isOtherChannel(worker: string | undefined, daemon: string): boolean {
  if (!worker) return false;
  const workerChannel = buildChannel(worker);
  const daemonChannel = buildChannel(daemon);
  return workerChannel !== null && daemonChannel !== null && workerChannel !== daemonChannel;
}

/**
 * Zwraca, czy wersja workera jest nowsza od wersji nadzorcy. Dwa buildy ze stemplem porównuje
 * czasem builda w obrębie jednego kanału; build z kanału bez stempla nigdy nie jest nowszy;
 * wydania porównuje jako wersje semantyczne.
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

/** Próg wersji: numer wydania i czas zatwierdzenia zmiany, od której działa dana zdolność. */
interface VersionGate {
  release: string;
  commitMs: number;
}

/**
 * Zwraca, czy wersja workera osiąga próg. Wersja równa wersji nadzorcy zawsze go osiąga; build ze
 * stemplem porównuje czasem zatwierdzenia; build z kanału bez stempla nie osiąga; wydanie porównuje
 * jako wersję semantyczną z numerem wydania progu.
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
