// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/skills/palette.ts
// Responsibility:   Walidator palet wykresów: pasmo jasności i próg chromy w OKLCH, separacja dla zaburzeń widzenia barw (protanopia, deuteranopia, tritanopia) i próg widzenia normalnego w OKLab, kontrast WCAG wobec powierzchni, tryb porządkowy oraz polecenie `danaco-code palette`.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

type Mode = "light" | "dark";
type Pairs = "adjacent" | "all";
type CheckState = boolean | "pass" | "floor" | "fail" | "relief";
/** Jeden wiersz raportu: nazwa kontroli, stan i opis. */
type ReportRow = readonly [name: string, state: CheckState, detail: string];
/** Wynik walidacji: wiersze raportu i ogólny wynik (`false` przy twardym błędzie). */
interface PaletteResult {
  readonly report: readonly ReportRow[];
  readonly ok: boolean;
}

/** Pasmo jasności OKLCH L dla trybu. */
const BAND: Record<Mode, readonly [number, number]> = { light: [0.43, 0.77], dark: [0.48, 0.67] };
/** Najmniejsza chroma OKLCH; poniżej odcień jest odbierany jako szary. */
const CHROMA_FLOOR = 0.1;
/** Cel i dolna granica ΔE×100 (OKLab) przy symulowanym protan/deutan; między nimi jest ostrzeżenie. */
const CVD_TARGET = 8.0;
const CVD_FLOOR = 6.0;
/** Twarda dolna granica ΔE×100 w widzeniu normalnym dla pary z listy par. */
const NORMAL_FLOOR = 15.0;
/** Najmniejszy kontrast WCAG znaku wobec powierzchni; mniejszy wymaga kodowania pomocniczego. */
const CONTRAST_MIN = 3.0;
const DEFAULT_SURFACE: Record<Mode, string> = { light: "#fcfcfb", dark: "#1a1a19" };
/** Tryb porządkowy: najmniejsza różnica L między sąsiednimi krokami i kontrast najjaśniejszego kroku. */
const ORDINAL_MIN_DL = 0.06;
const ORDINAL_LIGHT_FLOOR = 2.0;

type Matrix = readonly [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]];
/** Przekształcenia Machado, Oliveira i Fernandes (2009), nasilenie 1.0, w przestrzeni liniowej RGB. Progi są skalibrowane do tego modelu. */
const MACHADO: Record<"protan" | "deutan" | "tritan", Matrix> = {
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritan: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};

type Vec = readonly [number, number, number];

const hexToSrgb = (hex: string): Vec => {
  const h = hex.trim().replace(/^#/, "");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as unknown as Vec;
};

/** Białe znaki wspólne dla JavaScript i Pythona: ASCII oraz spacje i separatory Unicode. */
const WS_RUN = "[ \\t\\n\\v\\f\\r\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]+";
const stripWs = (value: string): string => value.replace(new RegExp(`^${WS_RUN}|${WS_RUN}$`, "g"), "");
/** Dzieli listę kolorów rozdzieloną przecinkami, obcinając białe znaki i pomijając puste wpisy. */
const splitColors = (raw: string | null | undefined): string[] => (raw ?? "").split(",").map(stripWs).filter(Boolean);
/** Czy tekst to kolor `#rrggbb` (znak `#` opcjonalny). */
const isHexColor = (value: string): boolean => /^#?[0-9a-fA-F]{6}$/.test(value);

const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const linear = (hex: string): Vec => hexToSrgb(hex).map(toLinear) as unknown as Vec;
const relativeLuminance = (hex: string): number => {
  const [r, g, b] = linear(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** Kontrast WCAG dwóch kolorów (od 1 do 21). */
function contrast(a: string, b: string): number {
  const [high, low] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

const apcaLuminance = (hex: string): number => {
  const [r, g, b] = hexToSrgb(hex).map((c) => c ** 2.4) as unknown as Vec;
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  return y >= 0.022 ? y : y + (0.022 - y) ** 1.414;
};

/** Kontrast jasności APCA 0.0.98G (Lc): ujemny dla jasnego tekstu na ciemnym tle. Kolejność argumentów: tekst, tło. */
function apca(text: string, background: string): number {
  const [t, b] = [apcaLuminance(text), apcaLuminance(background)] as const;
  if (Math.abs(b - t) < 0.0005) return 0;
  const c = 1.14 * (b > t ? b ** 0.56 - t ** 0.57 : b ** 0.65 - t ** 0.62);
  return Math.abs(c) < 0.1 ? 0 : (c - Math.sign(c) * 0.027) * 100;
}

function oklabFromLinear([r, g, b]: Vec): Vec {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
const oklab = (hex: string): Vec => oklabFromLinear(linear(hex));
/** Jasność L i chroma C w OKLCH. */
const oklch = (hex: string): readonly [number, number] => {
  const [L, a, b] = oklab(hex);
  return [L, Math.hypot(a, b)];
};
const okhue = (hex: string): number => {
  const [, a, b] = oklab(hex);
  return (((Math.atan2(b, a) * 180) / Math.PI) % 360 + 360) % 360;
};

function simulate(hex: string, kind: keyof typeof MACHADO): Vec {
  const [r, g, b] = linear(hex);
  const m = MACHADO[kind];
  const clamp = (c: number): number => Math.max(0, Math.min(1, c));
  return [clamp(m[0][0] * r + m[0][1] * g + m[0][2] * b), clamp(m[1][0] * r + m[1][1] * g + m[1][2] * b), clamp(m[2][0] * r + m[2][1] * g + m[2][2] * b)];
}

/** Odległość euklidesowa w OKLab ×100; bez `kind` w widzeniu normalnym. */
function deltaE(a: string, b: string, kind?: keyof typeof MACHADO): number {
  const x = oklabFromLinear(kind ? simulate(a, kind) : linear(a));
  const y = oklabFromLinear(kind ? simulate(b, kind) : linear(b));
  return 100 * Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

function pairList(n: number, pairs: Pairs): Array<[number, number]> {
  const list: Array<[number, number]> = [];
  if (pairs === "all") {
    for (let i = 0; i < n; i += 1) for (let j = i + 1; j < n; j += 1) list.push([i, j]);
  } else {
    for (let i = 0; i < n - 1; i += 1) list.push([i, i + 1]);
  }
  return list;
}

/**
 * Sprawdza paletę kategorialną: pasmo jasności, próg chromy, separację dla protan i deutan (tritan jest raportowany),
 * próg widzenia normalnego (twardy) i kontrast wobec powierzchni (poniżej 3:1 jest ostrzeżeniem „relief”).
 * Separacja w paśmie 6–8 jest ostrzeżeniem i nie zmienia `ok`. Wybór `pairs: "all"` obejmuje wykresy punktowe, bąbelkowe i mapy.
 */
function validatePalette(palette: readonly string[], options: { mode?: Mode; surface?: string; pairs?: Pairs } = {}): PaletteResult {
  const mode = options.mode ?? "light";
  const surface = options.surface ?? DEFAULT_SURFACE[mode];
  const pairs = options.pairs ?? "adjacent";
  const [lo, hi] = BAND[mode];
  const report: ReportRow[] = [];
  let ok = true;

  const offBand = palette.filter((c) => oklch(c)[0] < lo || oklch(c)[0] > hi).map((c) => [c, +oklch(c)[0].toFixed(3)]);
  if (offBand.length > 0) ok = false;
  report.push(["Lightness band", offBand.length === 0, offBand.length > 0 ? `outside band: ${JSON.stringify(offBand)}` : `all ${palette.length} inside L ${lo}–${hi}`]);

  const lowChroma = palette.filter((c) => oklch(c)[1] < CHROMA_FLOOR).map((c) => [c, +oklch(c)[1].toFixed(3)]);
  if (lowChroma.length > 0) ok = false;
  report.push(["Chroma floor", lowChroma.length === 0, lowChroma.length > 0 ? `below floor (reads gray): ${JSON.stringify(lowChroma)}` : `all ${palette.length} >= ${CHROMA_FLOOR}`]);

  const list = pairList(palette.length, pairs);
  const label = pairs === "all" ? "all-pairs" : "adjacent";
  let worst: [number, string, string, string] | null = null;
  for (const kind of ["protan", "deutan"] as const) {
    for (const [i, j] of list) {
      const d = deltaE(palette[i] as string, palette[j] as string, kind);
      if (worst === null || d < worst[0]) worst = [d, kind, palette[i] as string, palette[j] as string];
    }
  }
  const tritan = list.length > 0 ? Math.min(...list.map(([i, j]) => deltaE(palette[i] as string, palette[j] as string, "tritan"))) : 99;
  const worstD = worst === null ? 99 : worst[0];
  const cvd: CheckState = worstD >= CVD_TARGET ? "pass" : worstD >= CVD_FLOOR ? "floor" : "fail";
  if (cvd === "fail") ok = false;
  report.push(["CVD separation", cvd, worst === null ? "n/a" : `worst ${label} ${worst[3]}↔${worst[2]} ΔE ${worstD.toFixed(1)} (${worst[1]}) · tritan ${tritan.toFixed(1)}`]);

  let normalWorst: [number, string, string] | null = null;
  for (const [i, j] of list) {
    const d = deltaE(palette[i] as string, palette[j] as string);
    if (normalWorst === null || d < normalWorst[0]) normalWorst = [d, palette[i] as string, palette[j] as string];
  }
  const normalD = normalWorst === null ? 99 : normalWorst[0];
  const normal: CheckState = normalD >= NORMAL_FLOOR ? "pass" : "fail";
  if (normal === "fail") ok = false;
  report.push([
    "Normal-vision floor",
    normal,
    normalWorst === null ? "n/a" : `worst ${label} ${normalWorst[2]}↔${normalWorst[1]} ΔE ${normalD.toFixed(1)} (normal)` + (normalD >= NORMAL_FLOOR ? "" : ` — below ${NORMAL_FLOOR.toFixed(0)}, hard to tell apart even with full color vision`),
  ]);

  const lowContrast = palette.filter((c) => contrast(c, surface) < CONTRAST_MIN).map((c) => [c, +contrast(c, surface).toFixed(2)]);
  report.push(["Contrast vs surface", lowContrast.length > 0 ? "relief" : "pass", lowContrast.length > 0 ? `below ${CONTRAST_MIN}:1 — relief required (visible labels or table view): ${JSON.stringify(lowContrast)}` : `all ${palette.length} >= ${CONTRAST_MIN}:1`]);
  return { report, ok };
}

/**
 * Sprawdza rampę porządkową (jeden odcień): monotoniczna jasność, różnica L sąsiednich kroków co najmniej 0,06,
 * kontrast najjaśniejszego kroku z powierzchnią co najmniej 2:1 i rozrzut odcieni do 40°.
 */
function validateOrdinal(palette: readonly string[], options: { mode?: Mode; surface?: string } = {}): PaletteResult {
  const mode = options.mode ?? "light";
  const surface = options.surface ?? DEFAULT_SURFACE[mode];
  const report: ReportRow[] = [];
  let ok = true;
  const ls = palette.map((c) => oklch(c)[0]);
  const order = [...ls.keys()].sort((a, b) => (ls[a] as number) - (ls[b] as number));
  const mono = order.every((v, i) => v === i) || order.every((v, i) => v === ls.length - 1 - i);
  if (!mono) ok = false;
  report.push(["Lightness monotone", mono, mono ? "steps read light→dark" : `out of order — L values ${JSON.stringify(ls.map((l) => +l.toFixed(3)))}`]);

  const thin = ls
    .slice(1)
    .map((l, i) => [palette[i] as string, palette[i + 1] as string, Math.abs(l - (ls[i] as number))] as const)
    .filter(([, , gap]) => gap < ORDINAL_MIN_DL)
    .map(([a, b, gap]) => [a, b, +gap.toFixed(3)]);
  if (thin.length > 0) ok = false;
  report.push(["Adjacent ΔL", thin.length === 0, thin.length > 0 ? `steps too close: ${JSON.stringify(thin)}` : `all gaps >= ${ORDINAL_MIN_DL}`]);

  const byL = [...palette].sort((a, b) => oklch(a)[0] - oklch(b)[0]);
  const lightest = (mode === "light" ? byL[byL.length - 1] : byL[0]) as string;
  const lightContrast = contrast(lightest, surface);
  if (lightContrast < ORDINAL_LIGHT_FLOOR) ok = false;
  report.push(["Light-end contrast", lightContrast >= ORDINAL_LIGHT_FLOOR, `${lightest} at ${lightContrast.toFixed(2)}:1 vs surface` + (lightContrast >= ORDINAL_LIGHT_FLOOR ? "" : ` — below ${ORDINAL_LIGHT_FLOOR}:1 floor`)]);

  const hues = palette.map(okhue);
  let spread = hues.length > 0 ? Math.max(...hues) - Math.min(...hues) : 0;
  if (spread > 180) spread = 360 - spread;
  const oneHue = spread <= 40;
  if (!oneHue) ok = false;
  report.push(["Single hue", oneHue, `hue spread ${spread.toFixed(0)}°` + (oneHue ? "" : " — >40°, not a one-hue ramp")]);
  return { report, ok };
}

const GLYPH: Record<string, string> = { true: "PASS", false: "FAIL", pass: "PASS", floor: "WARN", fail: "FAIL", relief: "WARN" };

/** Tekst raportu w postaci wierszy `[PASS] Nazwa  opis` i podsumowania. */
function formatReport(result: PaletteResult, context: { mode: Mode; surface: string; ordinal: boolean; n: number }): string[] {
  const lines = [`Palette (${context.mode}, surface ${context.surface}, ${context.ordinal ? "ordinal ramp" : "categorical"}): ${context.n} slots`];
  for (const [name, state, detail] of result.report) lines.push(`  [${(GLYPH[String(state)] ?? String(state)).padEnd(4)}] ${name.padEnd(22)} ${detail}`);
  lines.push(`  → ${result.ok ? "ALL CHECKS PASS" : "FAILED — fix the marked checks"}` + (context.ordinal ? "  (ordinal: one hue, monotone L, visible step gaps, light end clears surface)" : "  (CVD in the 6–8 floor band is legal ONLY with secondary encoding: direct labels, gaps, or texture)"));
  return lines;
}

/** Zależności polecenia `palette`. */
interface PaletteCommandDeps {
  out(line: string): void;
  err(line: string): void;
}

const USAGE = 'usage: danaco-code palette "#hex,#hex,..." [--mode light|dark] [--surface #hex] [--pairs adjacent|all] [--ordinal]';

/**
 * Obsługuje `danaco-code palette "#rrggbb,..." [--mode light|dark] [--surface #rrggbb] [--pairs adjacent|all] [--ordinal]`.
 *
 * @returns 0, gdy żadna kontrola nie jest twardym błędem; 1 przy błędzie kontroli; 2 przy błędnym użyciu (flaga, wartość, kolor).
 */
function runPaletteCommand(args: readonly string[], deps: PaletteCommandDeps): number {
  const valueFlags = new Set(["--mode", "--surface", "--pairs"]);
  const choices: Record<string, readonly string[]> = { mode: ["light", "dark"], pairs: ["adjacent", "all"] };
  const options: Record<string, string | boolean> = {};
  let positional: string | null = null;
  for (let i = 0; i < args.length; i += 1) {
    let arg = args[i] as string;
    let value: string | undefined;
    const eq = arg.indexOf("=");
    if (eq > 0) {
      value = arg.slice(eq + 1);
      arg = arg.slice(0, eq);
    }
    if (valueFlags.has(arg)) {
      i += value === undefined ? 1 : 0;
      options[arg.slice(2)] = value ?? (args[i] as string | undefined) ?? "";
    } else if (arg === "--ordinal") options["ordinal"] = true;
    else if (arg.startsWith("--")) {
      deps.err(`unknown flag: ${arg}`);
      return 2;
    } else if (positional === null) positional = arg;
    else {
      deps.err(`unexpected extra positional: ${arg}`);
      return 2;
    }
  }
  for (const [key, allowed] of Object.entries(choices)) {
    const given = options[key];
    if (typeof given === "string" && !allowed.includes(given)) {
      deps.err(`--${key} must be one of: ${allowed.join(", ")} (got ${JSON.stringify(given)})`);
      return 2;
    }
  }
  const palette = splitColors(positional);
  if (palette.length === 0) {
    deps.err(USAGE);
    return 2;
  }
  const mode = (typeof options["mode"] === "string" ? options["mode"] : "light") as Mode;
  const rawSurface = typeof options["surface"] === "string" ? stripWs(options["surface"]) : "";
  const surface = rawSurface || DEFAULT_SURFACE[mode];
  const bad = [...palette, surface].filter((color) => !isHexColor(color));
  if (bad.length > 0) {
    deps.err(`invalid hex value(s): ${bad.join(", ")} — expected #rrggbb`);
    return 2;
  }
  const pairs = (typeof options["pairs"] === "string" ? options["pairs"] : "adjacent") as Pairs;
  const ordinal = options["ordinal"] === true;
  const result = ordinal ? validateOrdinal(palette, { mode, surface }) : validatePalette(palette, { mode, surface, pairs });
  for (const line of formatReport(result, { mode, surface, ordinal, n: palette.length })) deps.out(line);
  return result.ok ? 0 : 1;
}

export { BAND, CHROMA_FLOOR, CONTRAST_MIN, CVD_FLOOR, CVD_TARGET, DEFAULT_SURFACE, NORMAL_FLOOR, ORDINAL_LIGHT_FLOOR, ORDINAL_MIN_DL, apca, contrast, deltaE, formatReport, isHexColor, oklch, runPaletteCommand, splitColors, stripWs, validateOrdinal, validatePalette };
export type { Mode, PaletteCommandDeps, PaletteResult, Pairs, ReportRow };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
