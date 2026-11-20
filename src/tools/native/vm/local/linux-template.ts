// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { containerRunning, ensureImage, labelArguments, labelMap, removeContainer, templateName } from "./containers.ts";
import { lockTemplate, purgeDirectory, readTemplateMeta, TEMPLATE_META, waitUntil } from "./machine.ts";
import { linuxAllocation, qemuArguments, qemuImg, templateDir } from "./linux-settings.ts";
import type { LinuxSettings } from "./linux-settings.ts";
import { hostIdentity, kvmArguments, runChecked, StackError, tail } from "./runtime.ts";
import { argumentsOf, filled, settingsOf, signalOf, STATE_MODE } from "./settings.ts";
import { ensureSshKey, unixQuote } from "./ssh.ts";
import type { LocalContext } from "./stack.ts";

const SOFTWARE_DIRECTORY = "installed-software";
const BUILD_DIRECTORY = "template-build";
const FRESH_DIRECTORY = "template-new";
const OLD_DIRECTORY = "template-old";
const BASE_DISK = "baza.qcow2";

/** Ograniczenie czasu pobrania zegarem kontekstu razem z przerwaniem operacji. */
async function download(local: LocalContext, url: string, timeoutS: number, target?: string): Promise<string> {
  const controller = new AbortController();
  const onAbort = (): void => controller.abort();
  signalOf(local).addEventListener("abort", onAbort, { once: true });
  const cancel = local.call.context.clock.setTimeout(() => controller.abort(), timeoutS * 1000);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new StackError("pobranie " + url + ": HTTP " + response.status);
    if (target === undefined) return await response.text();
    await Bun.write(target, response);
    return target;
  } catch (error) {
    if (error instanceof StackError) throw error;
    throw new StackError("pobranie " + url + ": " + (error instanceof Error ? error.message : String(error)));
  } finally {
    cancel();
    signalOf(local).removeEventListener("abort", onAbort);
  }
}

async function sha512(path: string): Promise<string> {
  const hasher = new Bun.CryptoHasher("sha512");
  for await (const chunk of Bun.file(path).stream()) hasher.update(chunk);
  return hasher.digest("hex");
}

/** Obraz chmurowy Debiana w `installed-software/`, sprawdzony skrótem SHA-512 z pliku sum Debiana. */
async function sourceImage(local: LocalContext, linux: LinuxSettings): Promise<string> {
  const decision = await local.call.context.permission({ tool: local.call.context.call.tool, sideEffects: "network", input: {}, target: linux.SOURCE_URL });
  if (decision.behavior !== "allow") throw new StackError("pobranie obrazu Debiana odrzucone przez bramkę uprawnień" + (decision.reason === undefined ? "" : ": " + decision.reason));
  const sums = await download(local, linux.SOURCE_URL + linux.SOURCE_CHECKSUMS, linux.DOWNLOAD_TIMEOUT_S);
  const expected = sums.split("\n").find((line) => line.trim().endsWith(" " + linux.SOURCE_IMAGE))?.trim().split(/\s+/)[0] ?? "";
  if (expected === "") throw new StackError("plik sum " + linux.SOURCE_CHECKSUMS + " nie zawiera obrazu " + linux.SOURCE_IMAGE);
  const directory = join(local.stateDir, SOFTWARE_DIRECTORY);
  mkdirSync(directory, { recursive: true, mode: STATE_MODE });
  const image = join(directory, linux.SOURCE_IMAGE);
  if (existsSync(image) && (await sha512(image)) === expected) return image;
  local.call.progress("Pobieranie obrazu chmurowego Debiana 13");
  await download(local, linux.SOURCE_URL + linux.SOURCE_IMAGE, linux.DOWNLOAD_TIMEOUT_S, image + ".part");
  renameSync(image + ".part", image);
  if ((await sha512(image)) !== expected) {
    rmSync(image, { force: true });
    throw new StackError("skrót SHA-512 obrazu Debiana się nie zgadza — obraz usunięty");
  }
  return image;
}

/** Dokument cloud-init wzorca: konto z kluczem hosta i sudo, pakiety budowy, katalogi pracy i wyłączenie po konfiguracji. */
function userData(linux: LinuxSettings, key: string): string {
  const home = posix.dirname(linux.WORK_DIR);
  const document = {
    hostname: linux.HOSTNAME,
    timezone: linux.TIMEZONE,
    locale: linux.LOCALE,
    ssh_pwauth: false,
    disable_root: true,
    users: [{ name: linux.USER, groups: ["sudo"], shell: "/bin/bash", sudo: "ALL=(ALL) NOPASSWD:ALL", lock_passwd: true, ssh_authorized_keys: [key] }],
    package_update: true,
    packages: argumentsOf(linux.PACKAGES),
    runcmd: [
      ["sh", "-c", "sed -i 's/^# *" + linux.LOCALE + "/" + linux.LOCALE + "/' /etc/locale.gen && locale-gen"],
      ["sh", "-c", "mkdir -p " + unixQuote(linux.WORK_DIR) + " " + unixQuote(linux.PROGRAMS_DIR) + " && chown -R " + linux.USER + ":" + linux.USER + " " + unixQuote(home)],
      ["sh", "-c", "apt-get clean; rm -rf /var/lib/apt/lists/*; truncate -s 0 /etc/machine-id; fstrim -av || true"],
      ["touch", "/etc/cloud/cloud-init.disabled"],
    ],
    power_state: { mode: "poweroff", delay: "now", timeout: linux.POWEROFF_TIMEOUT_S, condition: true },
  };
  return "#cloud-config\n" + JSON.stringify(document) + "\n";
}

/** Katalog budowy pod blokadą `lockTemplate`: pozostałość po przerwanej budowie jest usuwana. */
async function claimBuild(local: LocalContext, linux: LinuxSettings): Promise<string> {
  const working = join(local.stateDir, BUILD_DIRECTORY);
  if (existsSync(working)) await purgeDirectory(local, working, linux.IMAGE);
  mkdirSync(join(working, "seed"), { recursive: true, mode: STATE_MODE });
  return working;
}

async function bootTemplate(local: LocalContext, linux: LinuxSettings, working: string, container: string): Promise<void> {
  const disk = linux.SESSION_MOUNT + "/" + BASE_DISK;
  const qemu = [linux.QEMU_PROGRAM, ...qemuArguments(linux, linuxAllocation(local, linux), disk, ""), "-smbios", filled(linux.SEED_SMBIOS, { port: linux.SEED_PORT })];
  const script = "cd " + unixQuote(linux.SESSION_MOUNT + "/seed") + " && " + filled(linux.SEED_COMMAND, { port: linux.SEED_PORT }) + " >/dev/null 2>&1 & exec " + qemu.map(unixQuote).join(" ");
  const labels = labelArguments(labelMap(settingsOf(local), { form: "local", environment: "linux", kind: "template", state: working, root: local.stateDir }));
  const identity = ["--user", hostIdentity(local.runtime, settingsOf(local)), ...kvmArguments(local.runtime, settingsOf(local))];
  await runChecked(local.runtime, settingsOf(local), "start maszyny wzorca", ["run", "-d", "--name", container, ...labels, ...identity, ...argumentsOf(linux.RUN_ARGS), "-v", working + ":" + linux.SESSION_MOUNT, "--entrypoint", "sh", linux.IMAGE, "-c", script]);
  local.call.progress("cloud-init: konto, narzędzia budowy (apt), wyłączenie — do kilku minut");
  const clock = local.call.context.clock;
  const finished = await waitUntil(local, {
    timeoutMs: linux.TEMPLATE_TIMEOUT_S * 1000,
    intervalMs: linux.TEMPLATE_POLL_S * 1000,
    check: async () => !(await containerRunning(local, container)),
    tick: (elapsed) => local.call.progress("cloud-init wzorca Debiana trwa " + Math.round(elapsed / 60_000) + " min (" + new Date(clock.now()).toISOString().slice(11, 16) + " UTC)"),
  });
  if (!finished) throw new StackError("budowa wzorca przekroczyła " + Math.round(linux.TEMPLATE_TIMEOUT_S / 60) + " min");
  const log = existsSync(join(working, linux.CONSOLE_FILE)) ? readFileSync(join(working, linux.CONSOLE_FILE), "utf8") : "";
  if (!/cloud-init/i.test(log)) throw new StackError("maszyna wzorca nie przeszła cloud-init: " + tail(log, settingsOf(local).ERROR_TAIL_CHARS));
}

/** Zapis wzorca obok bieżącego i zamiana katalogów, żeby przerwany zapis nie zostawił wzorca w połowie. */
async function storeTemplate(local: LocalContext, linux: LinuxSettings, working: string, key: string): Promise<void> {
  local.call.progress("Zapis wzorca (qemu-img convert, kompresja zer)");
  const fresh = join(local.stateDir, FRESH_DIRECTORY);
  await purgeDirectory(local, fresh, linux.IMAGE);
  mkdirSync(fresh, { recursive: true, mode: STATE_MODE });
  const convert = ["convert", "-O", "qcow2", linux.SESSION_MOUNT + "/" + BASE_DISK, linux.TEMPLATE_MOUNT + "/" + linux.DISK_FILE];
  await qemuImg(local, linux, [[working, linux.SESSION_MOUNT, true], [fresh, linux.TEMPLATE_MOUNT, false]], convert, linux.TEMPLATE_TIMEOUT_S * 1000);
  const meta = { zbudowany: new Date(local.call.context.clock.now()).toISOString(), system: "Debian 13 (trixie)", zrodlo: linux.SOURCE_URL + linux.SOURCE_IMAGE, pakiety: argumentsOf(linux.PACKAGES), dysk_gb: linux.DISK_GB, klucz: key };
  writeFileSync(join(fresh, TEMPLATE_META), JSON.stringify(meta, null, 2) + "\n");
  const current = templateDir(local);
  const old = join(local.stateDir, OLD_DIRECTORY);
  if (existsSync(current)) renameSync(current, old);
  renameSync(fresh, current);
  await purgeDirectory(local, old, linux.IMAGE);
}

async function buildTemplate(local: LocalContext, linux: LinuxSettings, key: string): Promise<void> {
  local.call.progress("Budowa wzorca Debiana 13 na tym hoście (pierwszy start formy lokalnej)");
  const container = templateName(settingsOf(local), "linux", local.stateDir);
  const working = await claimBuild(local, linux);
  try {
    const image = await sourceImage(local, linux);
    copyFileSync(image, join(working, BASE_DISK));
    writeFileSync(join(working, "seed", "meta-data"), "instance-id: " + linux.HOSTNAME + "-wzorzec\nlocal-hostname: " + linux.HOSTNAME + "\n");
    writeFileSync(join(working, "seed", "user-data"), userData(linux, key));
    local.call.progress("Dysk wzorca " + linux.DISK_GB + " GB (cienki) i pierwszy start z cloud-init");
    await qemuImg(local, linux, [[working, linux.SESSION_MOUNT, false]], ["resize", "-q", linux.SESSION_MOUNT + "/" + BASE_DISK, linux.DISK_GB + "G"]);
    await removeContainer(local, container);
    try {
      await bootTemplate(local, linux, working, container);
    } finally {
      await removeContainer(local, container, new AbortController().signal);
    }
    await storeTemplate(local, linux, working, key);
  } finally {
    await purgeDirectory(local, working, linux.IMAGE);
  }
}

/**
 * Wzorzec Debiana 13 gotowy do warstw sesji. Wzorzec zbudowany dla innego klucza SSH hosta jest budowany ponownie,
 * bo maszyny z niego nie przyjęłyby logowania.
 */
async function ensureLinuxTemplate(local: LocalContext, linux: LinuxSettings): Promise<string> {
  await ensureImage(local, linux.IMAGE);
  const key = await ensureSshKey(local);
  const dir = templateDir(local);
  const ready = (): boolean => existsSync(join(dir, linux.DISK_FILE)) && readTemplateMeta(dir)?.klucz === key;
  if (ready()) return dir;
  const release = lockTemplate(local);
  try {
    if (!ready()) await buildTemplate(local, linux, key);
  } finally {
    release();
  }
  return dir;
}

/** Stan wzorca w opisie puli. */
function templateState(local: LocalContext, linux: LinuxSettings): Record<string, unknown> {
  const dir = templateDir(local);
  const meta = readTemplateMeta(dir);
  return { jest: existsSync(join(dir, linux.DISK_FILE)), zbudowany: meta?.zbudowany ?? null, system: meta?.system ?? null, zrodlo: meta?.zrodlo ?? null };
}

export { download, sha512, sourceImage, userData, ensureLinuxTemplate, templateState };
