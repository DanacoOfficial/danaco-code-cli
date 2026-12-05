// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/minimal-image.ts
// Responsibility:   Moduł minimal-image.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/minimal-image — minimalny obraz rozruchowy do próby budowy i rozruchu pod qemu.
 *
 * Odpowiedzialność: moduł generuje sektor rozruchowy architektury x86, który po starcie wypisuje znacznik na pierwszym
 * porcie szeregowym i zatrzymuje procesor, buduje z niego dysk qcow2 programem qemu-img oraz uruchamia dysk programem
 * qemu z akceleracją kvm albo emulacją programową tcg, odczytując znacznik z pliku portu szeregowego. Obraz nie zawiera
 * systemu i nie wymaga sieci, dlatego służy do sprawdzenia, że host potrafi zbudować i uruchomić maszynę.
 *
 * Zależności: moduł korzysta z operacji systemu plików, ścieżek i procesów środowiska uruchomieniowego oraz
 * z typu wyniku skrótu kryptograficznego.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Znacznik wypisywany przez minimalny obraz na porcie szeregowym po rozruchu. */
const BOOT_MARKER = "DANACO-VM-OK";
const SECTOR_BYTES = 512;
const CODE_BYTES = 22;
const LOAD_ADDRESS = 0x7c00;

/**
 * Składa sektor rozruchowy: kod w trybie rzeczywistym czyta bajty znacznika i wysyła je na port 0x3F8, a po
 * ostatnim bajcie zatrzymuje procesor w pętli. Kod ma 22 bajty, a znacznik zakończony zerem leży tuż za nim.
 *
 * @param marker Znacznik do wypisania; tylko znaki ASCII.
 * @returns Sektor o długości 512 bajtów z sygnaturą rozruchową 0x55 0xAA.
 */
function bootSector(marker: string = BOOT_MARKER): Uint8Array {
  const text = Buffer.from(marker, "ascii");
  const address = LOAD_ADDRESS + CODE_BYTES;
  const code = [
    0xfa, // Instrukcja `cli` wyłącza przerwania.
    0x31, 0xc0, // Instrukcja `xor ax, ax` zeruje rejestr `ax`.
    0x8e, 0xd8, // Instrukcja `mov ds, ax` zeruje rejestr segmentu danych.
    0xbe, address & 0xff, address >> 8, // Instrukcja `mov si` ładuje adres znacznika do rejestru `si`.
    0xac, // Instrukcja `lodsb` rozpoczyna pętlę i wczytuje kolejny bajt znacznika do rejestru `al`.
    0x84, 0xc0, // Instrukcja `test al, al` sprawdza, czy bajt jest zerem kończącym znacznik.
    0x74, 0x06, // Instrukcja `jz` przechodzi do zatrzymania po bajcie zerowym.
    0xba, 0xf8, 0x03, // Instrukcja `mov dx, 0x03F8` ładuje numer portu szeregowego.
    0xee, // Instrukcja `out dx, al` wysyła bajt na port szeregowy.
    0xeb, 0xf5, // Instrukcja `jmp` wraca do instrukcji `lodsb` na początku pętli.
    0xf4, // Instrukcja `hlt` zatrzymuje procesor.
    0xeb, 0xfd, // Instrukcja `jmp` wraca do instrukcji `hlt`.
  ];
  const sector = new Uint8Array(SECTOR_BYTES);
  sector.set(code, 0);
  sector.set(text, code.length);
  sector[SECTOR_BYTES - 2] = 0x55;
  sector[SECTOR_BYTES - 1] = 0xaa;
  return sector;
}

/**
 * Oblicza skrót SHA-256 sektora rozruchowego.
 *
 * @param sector Sektor rozruchowy.
 * @returns Skrót zapisany szesnastkowo.
 */
function sectorDigest(sector: Uint8Array): string {
  return createHash("sha256").update(sector).digest("hex");
}

/** Wynik procesu pomocniczego: kod zakończenia oraz tekst błędu. */
interface ProgramRun {
  exitCode: number;
  stderr: string;
}

/**
 * Uruchamia program pomocniczy do zakończenia.
 *
 * @param argv Program z argumentami.
 * @returns Kod zakończenia i tekst błędu.
 */
async function runProgram(argv: readonly string[]): Promise<ProgramRun> {
  const child = Bun.spawn([...argv], { stdout: "ignore", stderr: "pipe" });
  const stderr = await new Response(child.stderr).text();
  return { exitCode: await child.exited, stderr };
}

/**
 * Buduje minimalny obraz: zapisuje sektor rozruchowy jako dysk surowy, dopełnia go do rozmiaru dysku i konwertuje
 * programem qemu-img do formatu qcow2.
 *
 * @param directory Katalog roboczy; jest tworzony, gdy nie istnieje.
 * @param qemuImg Ścieżka programu qemu-img.
 * @param sector Sektor rozruchowy.
 * @returns Ścieżka dysku qcow2.
 * @throws Error, gdy konwersja się nie powiedzie.
 */
async function buildMinimalImage(directory: string, qemuImg: string, sector: Uint8Array = bootSector()): Promise<string> {
  mkdirSync(directory, { recursive: true });
  const raw = join(directory, "minimalny.raw");
  const disk = join(directory, "minimalny.qcow2");
  const padded = new Uint8Array(SECTOR_BYTES * 2048);
  padded.set(sector, 0);
  writeFileSync(raw, padded);
  const result = await runProgram([qemuImg, "convert", "-f", "raw", "-O", "qcow2", raw, disk]);
  if (result.exitCode !== 0 || !existsSync(disk)) throw new Error("qemu-img convert: " + result.stderr.trim());
  return disk;
}

/**
 * Składa argumenty uruchomienia minimalnego obrazu bez okna, z portem szeregowym zapisywanym do pliku.
 *
 * @param disk Ścieżka dysku qcow2.
 * @param serial Ścieżka pliku portu szeregowego.
 * @param accel Mechanizm akceleracji: `kvm` albo `tcg`.
 * @returns Argumenty programu qemu bez nazwy programu.
 */
function bootArguments(disk: string, serial: string, accel: "kvm" | "tcg"): string[] {
  return ["-machine", "pc,accel=" + accel, "-cpu", accel === "kvm" ? "host" : "max", "-m", "64M", "-display", "none", "-monitor", "none", "-no-reboot", "-serial", "file:" + serial, "-drive", "file=" + disk + ",format=qcow2"];
}

/**
 * Uruchamia minimalny obraz i oczekuje na znacznik w pliku portu szeregowego; po jego pojawieniu się albo po upływie
 * limitu czasu zatrzymuje proces qemu.
 *
 * @param qemu Ścieżka programu qemu.
 * @param disk Ścieżka dysku qcow2.
 * @param directory Katalog na plik portu szeregowego.
 * @param accel Mechanizm akceleracji: `kvm` albo `tcg`.
 * @param timeoutMs Limit czasu oczekiwania na znacznik w milisekundach.
 * @param marker Oczekiwany znacznik.
 * @returns Zawartość pliku portu szeregowego w chwili zakończenia oczekiwania.
 */
async function bootMinimalImage(qemu: string, disk: string, directory: string, accel: "kvm" | "tcg", timeoutMs: number, marker: string = BOOT_MARKER): Promise<string> {
  const serial = join(directory, "szeregowy.log");
  writeFileSync(serial, "");
  const child = Bun.spawn([qemu, ...bootArguments(disk, serial, accel)], { stdout: "ignore", stderr: "ignore" });
  const deadline = Date.now() + timeoutMs;
  let text = "";
  try {
    while (Date.now() < deadline) {
      text = readFileSync(serial, "utf8");
      if (text.includes(marker)) break;
      await Bun.sleep(100);
    }
  } finally {
    child.kill();
    await child.exited;
  }
  return text;
}

export { BOOT_MARKER, bootSector, sectorDigest, buildMinimalImage, bootArguments, bootMinimalImage };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
