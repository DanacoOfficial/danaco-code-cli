// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { createHash } from "node:crypto";
import type { SpawnOutcome } from "../../core/index.ts";
import type { VmRequest } from "../requests.ts";
import type { Pool } from "../names.ts";
import { outcomeText, runChecked, StackError, succeeded } from "./runtime.ts";
import { settingsOf } from "./settings.ts";
import type { LocalSettings } from "./settings.ts";
import type { LocalContext, RuntimeOptions } from "./stack.ts";

/** Maszyna formy lokalnej: środowisko, sesja maszyny i publiczny profil (w studiu część nazwy). */
interface Identity {
  environment: Pool;
  vmSession: string;
  profile: string;
}

interface ContainerRecord {
  name: string;
  labels: Readonly<Record<string, string>>;
  running: boolean;
  startedAt: number;
}

/** Wiersze dziennika budowy obrazu oznaczające kolejny krok (Docker klasyczny, BuildKit, Podman). */
const BUILD_STEP = /^(Step \d+\/\d+|#\d+ \[|STEP \d+\/\d+)/;

type LabelKey = "form" | "environment" | "session" | "profile" | "slot" | "started" | "account" | "kind" | "state" | "root";

/** Skrót katalogu stanu w nazwach rozdziela konta i hosty na wspólnym środowisku kontenerów. */
const STATE_HASH_CHARS = 8;
type ContainerKind = "session" | "template";

function identityOf(request: VmRequest): Identity {
  return { environment: request.environment, vmSession: request.vmSession, profile: request.profile };
}

/** Początek skrótu SHA-256 tekstu (szesnastkowo) do nazw kontenerów, obrazów i katalogów. */
function shortHash(text: string, length: number): string {
  return createHash("sha256").update(text).digest("hex").slice(0, length);
}

function slug(text: string, max: number): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max);
}

/** Część nazwy z wartości podanej przez wywołującego; zmieniona przez zapis nazwy dostaje skrót oryginału, żeby nazwy się nie zderzały. */
function namePart(text: string, max: number): string {
  const part = slug(text, max);
  if (part === text) return part;
  return (part === "" ? "" : part + "-") + shortHash(text, 6);
}

/** `<CONTAINER_PREFIX>-<środowisko>-<skrót katalogu stanu>-<sesja>[-<profil>]`. */
function containerName(settings: LocalSettings, identity: Identity, stateDir: string): string {
  const parts = [settings.CONTAINER_PREFIX, identity.environment, shortHash(stateDir, STATE_HASH_CHARS), namePart(identity.vmSession, settings.NAME_MAX_CHARS)];
  if (identity.profile !== "") parts.push(namePart(identity.profile, settings.NAME_MAX_CHARS));
  return parts.join("-");
}

/** Nazwa kontenera budowy wzorca środowiska: `<CONTAINER_PREFIX>-<środowisko>-<skrót katalogu stanu>-template`. */
function templateName(settings: LocalSettings, environment: Pool, stateDir: string): string {
  return [settings.CONTAINER_PREFIX, environment, shortHash(stateDir, STATE_HASH_CHARS), "template"].join("-");
}

function labelKey(settings: LocalSettings, key: LabelKey): string {
  return settings.LABEL_PREFIX + "." + key;
}

function labelMap(settings: LocalSettings, values: Partial<Record<LabelKey, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [labelKey(settings, key as LabelKey), value]));
}

function labelArguments(labels: Readonly<Record<string, string>>): string[] {
  return Object.entries(labels).flatMap(([key, value]) => ["--label", key + "=" + value]);
}

function labelOf(settings: LocalSettings, record: ContainerRecord, key: LabelKey): string {
  return record.labels[labelKey(settings, key)] ?? "";
}

/** Porty kontenera publikowane wyłącznie na adresie `BIND_ADDRESS` pod portami efemerycznymi hosta. */
function publishArguments(settings: LocalSettings, ports: readonly string[]): string[] {
  return ports.flatMap((port) => ["-p", settings.BIND_ADDRESS + "::" + port]);
}

function recordOf(item: unknown): ContainerRecord | null {
  if (typeof item !== "object" || item === null) return null;
  const value = item as { Name?: unknown; Config?: { Labels?: unknown }; State?: { Running?: unknown; StartedAt?: unknown } };
  if (typeof value.Name !== "string") return null;
  const labels = typeof value.Config?.Labels === "object" && value.Config.Labels !== null ? (value.Config.Labels as Record<string, string>) : {};
  const started = typeof value.State?.StartedAt === "string" ? Date.parse(value.State.StartedAt) : Number.NaN;
  return { name: value.Name.replace(/^\//, ""), labels, running: value.State?.Running === true, startedAt: Number.isFinite(started) ? started : 0 };
}

/** Kontenery formy lokalnej środowiska tego katalogu stanu rozpoznane po etykietach (także zatrzymane); cudze konta są pomijane. */
async function listContainers(local: LocalContext, environment: Pool): Promise<ContainerRecord[]> {
  const runtime = local.runtime;
  const settings = settingsOf(local);
  const filters = ["--filter", "label=" + labelKey(settings, "environment") + "=" + environment, "--filter", "label=" + labelKey(settings, "root") + "=" + local.stateDir];
  const listed = await runChecked(runtime, settings, "wykaz kontenerów", ["ps", "-a", "-q", ...filters]);
  const ids = listed.stdout.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  if (ids.length === 0) return [];
  // Kontener usunięty między wykazem a odczytem daje kod błędu, ale pozostałe opisy są na wyjściu.
  const described = await runtime.run(["inspect", ...ids]);
  let parsed: unknown;
  try {
    parsed = JSON.parse(described.stdout);
  } catch {
    throw new StackError("opis kontenerów nieczytelny: " + outcomeText(described, settings));
  }
  return (Array.isArray(parsed) ? parsed : []).map(recordOf).filter((record): record is ContainerRecord => record !== null && labelOf(settings, record, "form") === "local");
}

/** Port hosta publikujący port kontenera, np. `22` albo `3389/udp`. */
async function publishedPort(local: LocalContext, name: string, port: string): Promise<number> {
  const outcome = await runChecked(local.runtime, settingsOf(local), "port " + port + " kontenera " + name, ["port", name, port.includes("/") ? port : port + "/tcp"]);
  const found = /:(\d+)\s*$/m.exec(outcome.stdout.split("\n")[0] ?? "");
  if (found === null) throw new StackError("port " + port + " kontenera " + name + " nie jest opublikowany");
  return Number(found[1]);
}

async function containerRunning(local: LocalContext, name: string): Promise<boolean> {
  const outcome = await local.runtime.run(["inspect", "-f", "{{.State.Running}}", name]);
  return succeeded(outcome) && outcome.stdout.trim() === "true";
}

/** Usuwa kontener wraz z procesami; brak kontenera nie jest błędem. */
async function removeContainer(local: LocalContext, name: string, signal?: AbortSignal): Promise<void> {
  const outcome = await local.runtime.run(["rm", "-f", name], signal === undefined ? {} : { signal });
  if (!succeeded(outcome) && !/no such|not found|no container/i.test(outcome.stderr + outcome.stdout)) throw new StackError("usunięcie kontenera " + name + ": " + outcomeText(outcome, settingsOf(local)));
}

/** Polecenie wewnątrz działającego kontenera (`<program> exec`), np. `adb` emulatora; wynik bez kontroli kodu wyjścia. */
function execInContainer(local: LocalContext, name: string, command: readonly string[], options: RuntimeOptions = {}): Promise<SpawnOutcome> {
  return local.runtime.run(["exec", ...(options.stdin === undefined ? [] : ["-i"]), name, ...command], options);
}

/** Zgoda bramki uprawnień na sieć: pusty napis albo powód odmowy. */
async function networkRefusal(local: LocalContext, target: string): Promise<string> {
  const context = local.call.context;
  const decision = await context.permission({ tool: context.call.tool, sideEffects: "network", input: {}, target });
  return decision.behavior === "allow" ? "" : "odrzucone przez bramkę uprawnień" + (decision.reason === undefined ? "" : ": " + decision.reason);
}

/** Obraz kontenera na hoście; brakujący pobiera po zgodzie bramki uprawnień (`sideEffects: network`). */
async function ensureImage(local: LocalContext, image: string): Promise<void> {
  const { runtime, call } = local;
  const settings = settingsOf(local);
  if (succeeded(await runtime.run(["image", "inspect", image]))) return;
  const refused = await networkRefusal(local, image);
  if (refused !== "") throw new StackError("pobranie obrazu " + image + " " + refused);
  call.progress("Pobieranie obrazu " + image);
  await runChecked(runtime, settings, "pobranie obrazu " + image, ["pull", image], { timeoutMs: settings.PULL_TIMEOUT_S * 1000 });
}

export {
  BUILD_STEP, STATE_HASH_CHARS, identityOf, shortHash, slug, containerName, templateName, labelKey, labelMap, labelArguments, labelOf, publishArguments, listContainers, publishedPort, containerRunning, removeContainer, execInContainer, networkRefusal, ensureImage,
};
export type { Identity, ContainerRecord, LabelKey, ContainerKind };
