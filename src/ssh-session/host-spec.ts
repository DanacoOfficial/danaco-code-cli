// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: ssh-session/host-spec (sektor pracy przez SSH Danaco Code CLI).
// Odpowiedzialność: moduł rozpoznaje zapis hosta podany przez użytkownika: nazwę wpisu z konfiguracji
//   SSH albo adres w postaci użytkownik@adres[:port]. Odrzuca zapisy, które program ssh mógłby uznać
//   za opcję albo które zawierają znaki sterujące, i zwraca argumenty adresu dla programu ssh.
// Zależności: moduł ssh-session/errors.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { SshSessionError } from "./errors.ts";

/** Interfejs opisuje host wskazany przez użytkownika: rodzaj zapisu, nazwę wyświetlaną i argumenty adresu dla programu ssh. */
interface HostSpec {
  readonly raw: string;
  readonly kind: "alias" | "address";
  readonly label: string;
  readonly destination: string;
  readonly user: string | undefined;
  readonly port: number | undefined;
  readonly sshArguments: readonly string[];
}

const SAFE_HOST_TEXT = /^[A-Za-z0-9._@:%[\]+-]+$/;

/**
 * Rozdziela część adresową zapisu na nazwę hosta i opcjonalny port.
 *
 * @param text Zapis bez składnika użytkownika, na przykład `serwer.example.com:2222` albo `[::1]:22`.
 * @returns Nazwa hosta i numer portu albo `undefined`, gdy zapis ma niepoprawny port.
 */
function splitHostAndPort(text: string): { host: string; port: number | undefined } | undefined {
  const bracket = /^\[([^\]]+)\](?::(\d+))?$/.exec(text);
  if (bracket !== null) return { host: bracket[1] ?? "", port: bracket[2] === undefined ? undefined : Number(bracket[2]) };
  const colons = text.split(":").length - 1;
  if (colons === 0) return { host: text, port: undefined };
  if (colons === 1) {
    const [host = "", port = ""] = text.split(":");
    return /^\d+$/.test(port) ? { host, port: Number(port) } : undefined;
  }
  return { host: text, port: undefined };
}

/**
 * Rozpoznaje zapis hosta podany w wierszu poleceń albo wybrany z listy.
 *
 * Zapis zawierający znak `@`, numer portu, kropkę albo dwukropek jest adresem, a pozostałe zapisy są nazwami
 * wpisów z konfiguracji SSH użytkownika. Zapis zaczynający się od myślnika jest odrzucany, ponieważ program ssh
 * uznałby go za opcję.
 *
 * @param input Zapis hosta.
 * @returns Opis hosta z argumentami adresu dla programu ssh.
 * @throws SshSessionError o kodzie `ERR_SSH_HOST_INVALID`, gdy zapis jest pusty, zawiera niedozwolone znaki albo ma niepoprawny port.
 */
function parseHostSpec(input: string): HostSpec {
  const raw = input.trim();
  const invalid = (reason: string): SshSessionError =>
    new SshSessionError("ERR_SSH_HOST_INVALID", raw, `Zapis hosta „${raw}” jest niepoprawny: ${reason}. Podaj nazwę wpisu z ~/.ssh/config albo adres w postaci użytkownik@adres[:port].`);
  if (raw === "") throw invalid("zapis jest pusty");
  if (raw.startsWith("-")) throw invalid("zapis nie może zaczynać się od myślnika");
  if (!SAFE_HOST_TEXT.test(raw)) throw invalid("zapis zawiera niedozwolone znaki");
  const at = raw.lastIndexOf("@");
  const user = at === -1 ? undefined : raw.slice(0, at);
  const rest = at === -1 ? raw : raw.slice(at + 1);
  if (user === "" || rest === "") throw invalid("brak nazwy użytkownika albo adresu");
  const split = splitHostAndPort(rest);
  if (split === undefined || split.host === "") throw invalid("niepoprawny numer portu");
  if (split.port !== undefined && (split.port < 1 || split.port > 65535)) throw invalid("numer portu spoza zakresu 1–65535");
  const address = user !== undefined || split.port !== undefined || /[.:]/.test(split.host);
  if (!address) {
    return { raw, kind: "alias", label: raw, destination: raw, user: undefined, port: undefined, sshArguments: [raw] };
  }
  const destination = user === undefined ? split.host : `${user}@${split.host}`;
  const portArguments = split.port === undefined ? [] : ["-p", String(split.port)];
  return { raw, kind: "address", label: raw, destination, user, port: split.port, sshArguments: [...portArguments, destination] };
}

export { parseHostSpec };
export type { HostSpec };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
