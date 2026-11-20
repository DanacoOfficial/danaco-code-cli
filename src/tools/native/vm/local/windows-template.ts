// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { containerRunning, ensureImage, labelArguments, labelMap, publishArguments, publishedPort, removeContainer, templateName } from "./containers.ts";
import { lockTemplate, purgeDirectory, readTemplateMeta, reclaimDirectory, TEMPLATE_META, waitUntil } from "./machine.ts";
import { runChecked, StackError } from "./runtime.ts";
import { argumentsOf, settingsOf, STATE_MODE } from "./settings.ts";
import { ensureSshKey, KEY_MODE, sshAnswers } from "./ssh.ts";
import type { LocalContext } from "./stack.ts";
import { accountFile, encodedScript, environmentArguments, oemDir, windowsTemplateDir } from "./windows-settings.ts";
import type { WindowsSettings } from "./windows-settings.ts";

const BUILD_DIRECTORY = "template-build";
const OLD_DIRECTORY = "template-old";
const OEM_SCRIPT = "install.bat";
const READY_TEXT = "gotowe";
const MINUTE_MS = 60_000;

/** Znaki specjalne wiersza `cmd.exe` w treści klucza zapisywanej przez `echo`. */
function cmdEscaped(text: string): string {
  return text.replace(/[\^&|<>]/g, (character) => "^" + character);
}

/** Skrypt pierwszego logowania wzorca: serwer OpenSSH z kluczem hosta Code CLI, PowerShell jako powłoka SSH, bez uśpienia i blokady. */
function oemScript(windows: WindowsSettings, key: string): string {
  const powershell = 'powershell -NoProfile -ExecutionPolicy Bypass -Command "';
  const keys = windows.AUTHORIZED_KEYS_FILE;
  return [
    "@echo off",
    powershell + 'Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0"',
    powershell + 'Set-Service -Name sshd -StartupType Automatic; Start-Service sshd"',
    powershell + "New-NetFirewallRule -Name sshd-danaco -DisplayName 'OpenSSH (Danaco)' -Enabled True -Direction Inbound -Protocol TCP -Action Allow -LocalPort " + windows.SSH_PORT + ' -ErrorAction SilentlyContinue"',
    powershell + "New-ItemProperty -Path 'HKLM:\\SOFTWARE\\OpenSSH' -Name DefaultShell -Value '" + windows.SSH_SHELL + "' -PropertyType String -Force\"",
    "echo " + cmdEscaped(key) + "> " + keys,
    "icacls " + keys + ' /inheritance:r /grant "Administrators:F" /grant "SYSTEM:F"',
    "powercfg /change standby-timeout-ac 0",
    "powercfg /change monitor-timeout-ac 0",
    "powercfg /change hibernate-timeout-ac 0",
    'reg add "HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\Personalization" /v NoLockScreen /t REG_DWORD /d 1 /f',
    'reg add "HKCU\\Control Panel\\Desktop" /v ScreenSaveActive /t REG_SZ /d 0 /f',
  ].join("\r\n") + "\r\n";
}

/** Plik konta z losowym hasłem tworzony raz z prawami 0600; hasło nie trafia do argumentów ani środowiska Code CLI. */
function ensureAccount(local: LocalContext, windows: WindowsSettings): string {
  const file = accountFile(local);
  if (!existsSync(file)) writeFileSync(file, "USERNAME=" + windows.USER + "\nPASSWORD=" + randomBytes(windows.PASSWORD_BYTES).toString("base64url") + "\n", { mode: KEY_MODE });
  if ((statSync(file).mode & 0o777) !== KEY_MODE) chmodSync(file, KEY_MODE);
  return file;
}

function writeOem(local: LocalContext, windows: WindowsSettings, key: string): string {
  const directory = oemDir(local);
  mkdirSync(directory, { recursive: true, mode: STATE_MODE });
  writeFileSync(join(directory, OEM_SCRIPT), oemScript(windows, key));
  return directory;
}

/** Katalog budowy pod blokadą `lockTemplate`: pozostałość po przerwanej instalacji jest usuwana. */
async function claimBuild(local: LocalContext, windows: WindowsSettings): Promise<string> {
  const working = join(local.stateDir, BUILD_DIRECTORY);
  if (existsSync(working)) await purgeDirectory(local, working, windows.IMAGE);
  mkdirSync(working, { recursive: true, mode: STATE_MODE });
  return working;
}

/** Instalacja dockur do katalogu budowy; gotowość wzorca to odpowiedź SSH po skrypcie OEM, potem zamknięcie ACPI. */
async function installTemplate(local: LocalContext, windows: WindowsSettings, working: string, container: string, key: string): Promise<void> {
  const oem = writeOem(local, windows, key);
  const labels = labelArguments(labelMap(settingsOf(local), { form: "local", environment: "windows", kind: "template", state: working, root: local.stateDir }));
  const ports = publishArguments(settingsOf(local), [String(windows.SSH_PORT), String(windows.WEB_PORT)]);
  const volumes = ["-v", working + ":" + windows.STORAGE_MOUNT, "-v", oem + ":" + windows.OEM_MOUNT + ":ro"];
  await runChecked(local.runtime, settingsOf(local), "start instalacji Windows", [
    "run", "-d", "--name", container, ...labels, ...ports, ...environmentArguments(local, windows), "--env-file", ensureAccount(local, windows),
    "--device", settingsOf(local).KVM_DEVICE, ...argumentsOf(windows.RUN_ARGS), ...volumes, windows.IMAGE,
  ]);
  const web = await publishedPort(local, container, String(windows.WEB_PORT));
  const target = { host: settingsOf(local).BIND_ADDRESS, port: await publishedPort(local, container, String(windows.SSH_PORT)), user: windows.USER, knownHosts: join(working, "known_hosts") };
  local.call.progress("Instalacja Windows 11 do wzorca; podgląd http://" + settingsOf(local).BIND_ADDRESS + ":" + web);
  const installed = await waitUntil(local, {
    timeoutMs: windows.TEMPLATE_TIMEOUT_S * 1000,
    intervalMs: windows.TEMPLATE_POLL_S * 1000,
    check: () => sshAnswers(local, target, encodedScript("echo " + READY_TEXT), READY_TEXT),
    alive: () => containerRunning(local, container),
    stoppedText: "instalacja Windows zakończyła się przed uruchomieniem SSH",
    tick: (elapsed) => local.call.progress("Instalacja Windows 11 do wzorca trwa " + Math.round(elapsed / MINUTE_MS) + " min (pierwszy start)"),
  });
  if (!installed) throw new StackError("instalacja Windows przekroczyła " + Math.round(windows.TEMPLATE_TIMEOUT_S / 60) + " min");
  local.call.progress("Zamykanie Windows (ACPI) przed zapisem wzorca");
  await runChecked(local.runtime, settingsOf(local), "zamknięcie Windows", ["stop", "-t", String(windows.STOP_GRACE_S), container], { timeoutMs: (windows.STOP_GRACE_S + settingsOf(local).COMMAND_TIMEOUT_S) * 1000 });
  rmSync(target.knownHosts, { force: true });
}

async function buildTemplate(local: LocalContext, windows: WindowsSettings, key: string): Promise<void> {
  const decision = await local.call.context.permission({ tool: local.call.context.call.tool, sideEffects: "network", input: {}, target: windows.IMAGE });
  if (decision.behavior !== "allow") throw new StackError("instalacja Windows z sieci odrzucona przez bramkę uprawnień" + (decision.reason === undefined ? "" : ": " + decision.reason));
  local.call.progress("Budowa wzorca Windows 11 na tym hoście (pierwszy start formy lokalnej, do " + Math.round(windows.TEMPLATE_TIMEOUT_S / 60) + " min)");
  const container = templateName(settingsOf(local), "windows", local.stateDir);
  const working = await claimBuild(local, windows);
  try {
    await removeContainer(local, container);
    try {
      await installTemplate(local, windows, working, container, key);
    } finally {
      await removeContainer(local, container, new AbortController().signal);
    }
    await reclaimDirectory(local, working, windows.IMAGE);
    const meta = { zbudowany: new Date(local.call.context.clock.now()).toISOString(), system: "Windows 11", zrodlo: windows.IMAGE, klucz: key };
    writeFileSync(join(working, TEMPLATE_META), JSON.stringify(meta, null, 2) + "\n");
    const current = windowsTemplateDir(local);
    const old = join(local.stateDir, OLD_DIRECTORY);
    if (existsSync(current)) renameSync(current, old);
    renameSync(working, current);
    await purgeDirectory(local, old, windows.IMAGE);
  } finally {
    if (existsSync(working)) await purgeDirectory(local, working, windows.IMAGE);
  }
}

/** Wzorzec Windows 11 gotowy do warstw sesji; wzorzec z innym kluczem SSH hosta jest instalowany ponownie. */
async function ensureWindowsTemplate(local: LocalContext, windows: WindowsSettings): Promise<string> {
  await ensureImage(local, windows.IMAGE);
  const key = await ensureSshKey(local);
  ensureAccount(local, windows);
  writeOem(local, windows, key);
  const dir = windowsTemplateDir(local);
  const ready = (): boolean => existsSync(join(dir, windows.DISK_FILE)) && readTemplateMeta(dir)?.klucz === key;
  if (ready()) return dir;
  const release = lockTemplate(local);
  try {
    if (!ready()) await buildTemplate(local, windows, key);
  } finally {
    release();
  }
  return dir;
}

function windowsTemplateState(local: LocalContext, windows: WindowsSettings): Record<string, unknown> {
  const dir = windowsTemplateDir(local);
  const meta = readTemplateMeta(dir);
  return { jest: existsSync(join(dir, windows.DISK_FILE)), zbudowany: meta?.zbudowany ?? null, system: meta?.system ?? null, zrodlo: meta?.zrodlo ?? null };
}

export { oemScript, ensureAccount, ensureWindowsTemplate, windowsTemplateState };
