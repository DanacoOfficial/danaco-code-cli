// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: ssh-session/picker (sektor pracy przez SSH Danaco Code CLI).
// Odpowiedzialność: moduł pokazuje użytkownikowi wykaz hostów odczytanych z jego konfiguracji SSH i przyjmuje wybór:
//   numer pozycji, nazwę wpisu albo adres w postaci użytkownik@adres[:port]. Pusta odpowiedź oznacza rezygnację.
// Zależności: moduł ssh-session/config-hosts.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { ConfiguredHost } from "./config-hosts.ts";

/** Interfejs opisuje wejście i wyjście terminala używane przy wyborze hosta. */
interface PickerIo {
  prompt(question: string): Promise<string | undefined>;
  write(text: string): void;
}

/**
 * Opisuje wpis hosta w jednym wierszu wykazu: nazwa wpisu i, jeśli są ustawione, użytkownik, adres oraz port.
 *
 * @param host Wpis z konfiguracji SSH.
 * @returns Tekst opisu bez numeru pozycji.
 */
function describeHost(host: ConfiguredHost): string {
  const target = host.hostName === undefined ? "" : `${host.user === undefined ? "" : `${host.user}@`}${host.hostName}${host.port === undefined ? "" : `:${host.port}`}`;
  return target === "" ? host.alias : `${host.alias}  (${target})`;
}

/**
 * Pokazuje wykaz hostów i przyjmuje wybór użytkownika.
 *
 * @param hosts Hosty z konfiguracji SSH użytkownika.
 * @param io Wejście i wyjście terminala.
 * @returns Nazwa wpisu albo adres wybrany przez użytkownika; `undefined`, gdy użytkownik zrezygnował.
 */
async function chooseHost(hosts: readonly ConfiguredHost[], io: PickerIo): Promise<string | undefined> {
  if (hosts.length === 0) io.write("W ~/.ssh/config nie ma jeszcze żadnych hostów.\n");
  else {
    io.write("Hosty z konfiguracji SSH (~/.ssh/config):\n");
    hosts.forEach((host, index) => io.write(`${String(index + 1).padStart(3)}. ${describeHost(host)}\n`));
  }
  const answer = (await io.prompt("Wybierz numer albo nazwę hosta, albo wpisz użytkownik@adres[:port] (puste: rezygnacja)\n> "))?.trim() ?? "";
  if (answer === "") return undefined;
  if (/^\d+$/.test(answer)) return hosts[Number(answer) - 1]?.alias ?? undefined;
  return answer;
}

export { chooseHost, describeHost };
export type { PickerIo };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
