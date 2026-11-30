// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: ssh-session/errors (sektor pracy przez SSH Danaco Code CLI).
// Odpowiedzialność: moduł definiuje błąd pracy przez SSH wraz ze stabilnymi kodami przyczyn oraz
//   rozpoznaje przyczynę niepowodzenia połączenia na podstawie wyjścia błędów programu ssh i zwraca
//   komunikat dla użytkownika. Komunikaty wskazują czynność, która usuwa przyczynę.
// Zależności: moduł nie ma zależności od innych modułów produktu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/** Kody przyczyn niepowodzenia pracy przez SSH. */
type SshFailureCode =
  | "ERR_SSH_CLIENT_MISSING"
  | "ERR_SSH_CLIENT_OLD"
  | "ERR_SSH_HOST_INVALID"
  | "ERR_SSH_HOST_UNKNOWN"
  | "ERR_SSH_KEY_REJECTED"
  | "ERR_SSH_HOST_KEY_UNTRUSTED"
  | "ERR_SSH_UNREACHABLE"
  | "ERR_SSH_HOST_UNSUPPORTED"
  | "ERR_SSH_INSTALL_FAILED"
  | "ERR_SSH_INSTALL_PENDING"
  | "ERR_SSH_REMOTE_START"
  | "ERR_SSH_LOST";

/** Klasa opisuje błąd pracy przez SSH: pole `code` zawiera stabilny kod przyczyny, a pole `host` nazwę hosta, którego błąd dotyczy. */
class SshSessionError extends Error {
  readonly code: SshFailureCode;
  readonly host: string;

  constructor(code: SshFailureCode, host: string, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "SshSessionError";
    this.code = code;
    this.host = host;
  }
}

/** Najstarsza wersja OpenSSH, z którą działa Code CLI: wersja 7.6 wprowadziła politykę `accept-new` i skok `-J` w obecnej postaci. */
const MINIMUM_OPENSSH = { major: 7, minor: 6 } as const;

/**
 * Rozpoznaje wersję OpenSSH w wyjściu polecenia `ssh -V`.
 *
 * @param text Wyjście polecenia `ssh -V`, na przykład `OpenSSH_9.6p1 Ubuntu-3ubuntu13`.
 * @returns Numer główny i poboczny wersji albo `undefined`, gdy wyjście nie pochodzi z OpenSSH.
 */
function parseOpensshVersion(text: string): { major: number; minor: number } | undefined {
  const match = /OpenSSH[_ ](?:for_Windows_)?(\d+)\.(\d+)/.exec(text);
  if (match === null) return undefined;
  return { major: Number(match[1]), minor: Number(match[2]) };
}

/**
 * Sprawdza, czy wersja OpenSSH spełnia wymaganie Code CLI.
 *
 * @param version Rozpoznana wersja programu ssh.
 * @returns Wartość prawda, gdy wersja nie jest starsza niż 7.6.
 */
function opensshIsSupported(version: { major: number; minor: number }): boolean {
  if (version.major !== MINIMUM_OPENSSH.major) return version.major > MINIMUM_OPENSSH.major;
  return version.minor >= MINIMUM_OPENSSH.minor;
}

/**
 * Buduje komunikat o nieobsługiwanym systemie albo architekturze hosta.
 *
 * @param host Nazwa hosta.
 * @param detected Opis rozpoznanego systemu i architektury albo tekst pusty, gdy host nie odpowiedział poleceniem `uname`.
 * @returns Błąd pracy przez SSH o kodzie `ERR_SSH_HOST_UNSUPPORTED`.
 */
function unsupportedHostError(host: string, detected: string): SshSessionError {
  const what = detected === "" ? "host nie odpowiedział poleceniem uname" : `rozpoznano: ${detected}`;
  return new SshSessionError(
    "ERR_SSH_HOST_UNSUPPORTED",
    host,
    `Połączono z hostem „${host}”, lecz jego system lub architektura nie są obsługiwane w pracy przez SSH (${what}). Obsługiwane cele: linux-x64, linux-arm64, darwin-x64 i darwin-arm64.`,
  );
}

/** Opis wzorca w wyjściu błędów programu ssh i kodu przyczyny, który ten wzorzec wskazuje. */
interface FailureRule {
  readonly pattern: RegExp;
  readonly code: SshFailureCode;
  readonly message: (host: string, destination: string, detail: string) => string;
}

const FAILURE_RULES: readonly FailureRule[] = [
  {
    pattern: /Host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED|No (?:ECDSA|RSA|ED25519) host key is known|host key for .* has changed/i,
    code: "ERR_SSH_HOST_KEY_UNTRUSTED",
    message: (host, destination) =>
      `Klucz hosta „${host}” nie jest zaufany: nie ma go w pliku known_hosts albo różni się od zapisanego. Połącz się raz poleceniem „ssh ${destination}” w terminalu, sprawdź odcisk klucza, potwierdź go i ponów próbę.`,
  },
  {
    pattern: /Could not resolve hostname|Name or service not known|nodename nor servname provided/i,
    code: "ERR_SSH_HOST_UNKNOWN",
    message: (host) =>
      `Host „${host}” nie występuje w konfiguracji SSH (~/.ssh/config) i nie daje się rozwiązać jako adres. Dodaj wpis Host albo podaj adres w postaci użytkownik@adres[:port].`,
  },
  {
    pattern: /Permission denied|Too many authentication failures|No more authentication methods|no mutual signature algorithm/i,
    code: "ERR_SSH_KEY_REJECTED",
    message: (host) =>
      `Host „${host}” odrzucił klucz SSH. Sprawdź nazwę użytkownika oraz to, że klucz jest załadowany do agenta kluczy albo wskazany w ~/.ssh/config (IdentityFile). Code CLI nie pyta o hasło ani kod jednorazowy.`,
  },
  {
    pattern: /Bad configuration option|Unsupported option|unknown option|illegal option/i,
    code: "ERR_SSH_CLIENT_OLD",
    message: () =>
      "Program ssh na tym urządzeniu nie obsługuje opcji wymaganych przez Code CLI; jest starszy niż OpenSSH 7.6. Zaktualizuj go i ponów próbę.",
  },
  {
    pattern: /Connection refused|Connection timed out|Operation timed out|No route to host|Network is unreachable|Connection closed by|Connection reset|kex_exchange_identification|timed out/i,
    code: "ERR_SSH_UNREACHABLE",
    message: (host, _destination, detail) =>
      `Nie można połączyć się z hostem „${host}”: ${detail}. Sprawdź port i to, że serwer SSH działa na hoście, a następnie ponów próbę.`,
  },
];

/**
 * Rozpoznaje przyczynę niepowodzenia połączenia na podstawie wyjścia błędów programu ssh.
 *
 * @param stderr Wyjście błędów programu ssh.
 * @param host Nazwa hosta użyta w komunikatach.
 * @param destination Adres docelowy w postaci przekazanej programowi ssh, użyty w poleceniu podanym użytkownikowi.
 * @returns Błąd o rozpoznanym kodzie, a gdy wyjście nie pasuje do żadnego wzorca, błąd `ERR_SSH_UNREACHABLE` z treścią wyjścia.
 */
function classifySshFailure(stderr: string, host: string, destination: string): SshSessionError {
  const detail = stderr.trim().split("\n").filter((line) => line.trim() !== "").slice(-3).join(" ").slice(0, 300);
  for (const rule of FAILURE_RULES) {
    if (rule.pattern.test(stderr)) return new SshSessionError(rule.code, host, rule.message(host, destination, detail));
  }
  return new SshSessionError("ERR_SSH_UNREACHABLE", host, `Połączenie z hostem „${host}” nie powiodło się${detail === "" ? "" : `: ${detail}`}.`);
}

export { SshSessionError, MINIMUM_OPENSSH, parseOpensshVersion, opensshIsSupported, unsupportedHostError, classifySshFailure };
export type { SshFailureCode };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
