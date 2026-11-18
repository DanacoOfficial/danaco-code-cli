// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Porównywanie wersji silnika. Nadzorca używa go do oceny, czy proces roboczy jest nowszy od
// niego, pochodzi z innego kanału budowania albo osiąga wskazany próg wersji. Kanał i czas
// budowania odczytujemy z numeru wersji.

const BUILD_CHANNELS: readonly string[] = ["dev", "engine", "aot"];

/** Stempel budowania: kanał, data (osiem cyfr) i czas (sześć cyfr) po literze `t`. */
const BUILD_STAMP = new RegExp(
  "-(?:" + BUILD_CHANNELS.join("|") + ")\\.(\\d{8})\\.t(\\d{6})(?:\\.|$)",
  "g",
);

function buildChannel(version: string): string | null {
  return BUILD_CHANNELS.find((channel) => version.includes("-" + channel + ".")) ?? null;
}

function isChannelBuild(version: string): boolean {
  return buildChannel(version) !== null;
}

/** Czas budowania jest w milisekundach. Stempel niebędący poprawną datą daje `null`. */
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

interface Semver {
  core: [number, number, number];
  pre: string[];
}

function parseSemver(version: string): Semver | null {
  const match = SEMVER.exec(version.trim());
  if (!match) return null;
  const core: [number, number, number] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return { core, pre: match[4] ? match[4].split(".") : [] };
}

/** Zgodnie ze specyfikacją SemVer identyfikatory liczbowe poprzedzają tekstowe. */
function comparePreId(left: string, right: string): number {
  const leftNumeric = /^\d+$/.test(left);
  const rightNumeric = /^\d+$/.test(right);
  if (leftNumeric && rightNumeric) return Math.sign(Number(left) - Number(right));
  if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1;
  return left === right ? 0 : left < right ? -1 : 1;
}

/** Wersja bez członu przedpremierowego jest wyższa od wersji z członem. */
function comparePre(left: string[], right: string[]): number {
  if (left.length === 0 || right.length === 0) return Math.sign(right.length - left.length);
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    const order = comparePreId(left[index] ?? "", right[index] ?? "");
    if (order !== 0) return order;
  }
  return Math.sign(left.length - right.length);
}

function compareSemver(left: Semver, right: Semver): number {
  for (let index = 0; index < 3; index++) {
    const order = Math.sign((left.core[index] ?? 0) - (right.core[index] ?? 0));
    if (order !== 0) return order;
  }
  return comparePre(left.pre, right.pre);
}

/** Brak wersji procesu roboczego lub wydanie bez kanału po którejkolwiek stronie daje `false`. */
function isOtherChannel(worker: string | undefined, daemon: string): boolean {
  if (!worker) return false;
  const workerChannel = buildChannel(worker);
  const daemonChannel = buildChannel(daemon);
  return workerChannel !== null && daemonChannel !== null && workerChannel !== daemonChannel;
}

/**
 * Dwa budowania ze stemplem porównujemy czasem budowania w obrębie jednego kanału. Budowanie bez
 * stempla nigdy nie jest nowsze, a wydania porównujemy jako wersje semantyczne.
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

/** Próg określa wydanie i czas zatwierdzenia zmiany, od której działa dana zdolność. */
interface VersionGate {
  release: string;
  commitMs: number;
}

/**
 * Wersja równa wersji nadzorcy zawsze osiąga próg. Budowanie ze stemplem porównujemy czasem
 * zatwierdzenia, a wydanie numerem wydania progu; budowanie bez stempla progu nie osiąga.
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
