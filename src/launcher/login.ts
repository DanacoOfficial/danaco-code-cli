// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: launcher/login (logowanie konta OAuth w powłoce terminala).
// Odpowiedzialność: moduł prowadzi logowanie konta w protokole OAuth w powłoce terminala:
//   prezentuje adres autoryzacji, przyjmuje kod wklejony w postaci kodu i stanu, wymienia go na
//   poświadczenie, zapisuje konto w rejestrze oraz ustawia je jako aktywne dla wskazanej grupy sesji.
// Zależności: moduł korzysta z odczytu kluczy sektora, procedury logowania OAuth oraz rejestru kont
//   warstwy bramy, a także z funkcji odczytu katalogu domowego środowiska uruchomieniowego.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { homedir } from "node:os";
import type { EnvSource } from "../config/index.ts";
import { readSectorKeys } from "../sdk/keys.ts";
import type { SectorKeys } from "../sdk/keys.ts";
import { createOAuthLoginFlow } from "../gateway/oauth-login.ts";
import { createAccountRegistry, validAccountName } from "../gateway/account-setup.ts";
import type { AccountCredential, AccountDescriptor } from "../gateway/accounts.ts";

/** Interfejs wejścia i wyjścia powłoki terminala używany podczas logowania. */
interface LoginIo {
  write(text: string): void;
  prompt(question: string): Promise<string>;
}

/**
 * Podzbiór procedury logowania OAuth wymagany przez moduł; spełniają go odpowiednio typy
 * OAuthLoginFlow oraz AccountRegistry warstwy bramy.
 */
interface LoginFlow {
  begin(name: string, label?: string): Promise<{ url: string; expires_at: string }>;
  complete(
    code: string,
    state?: string,
  ): Promise<{ name: string; label?: string; credential: AccountCredential; credentialsPath?: string }>;
}

/** Podzbiór rejestru kont wymagany do zapisania konta i ustawienia go aktywnym dla grupy sesji. */
interface LoginRegistry {
  add(descriptor: AccountDescriptor, credential?: AccountCredential): Promise<void>;
  switchTo(group: string, name: string): Promise<void>;
  activeFor(group: string): string | undefined;
}

/** Zależności wstrzykiwane umożliwiające zastąpienie procedury logowania i rejestru kont. */
interface LoginDeps {
  createFlow?: (env: EnvSource, keys: SectorKeys, home: string) => LoginFlow | undefined;
  createRegistry?: (env: EnvSource, keys: SectorKeys, home: string) => Promise<LoginRegistry>;
}

/** Parametry wywołania procedury logowania konta w protokole OAuth. */
interface LoginOptions {
  env: EnvSource;
  name: string;
  io: LoginIo;
  label?: string;
  group?: string;
  home?: string;
  deps?: LoginDeps;
}

/** Wynik logowania: znacznik powodzenia oraz komunikat przeznaczony dla Operatora. */
interface LoginOutcome {
  ok: boolean;
  message: string;
}

function defaultFlow(env: EnvSource, keys: SectorKeys, home: string): LoginFlow | undefined {
  return createOAuthLoginFlow(env, keys, home);
}

function defaultRegistry(env: EnvSource, keys: SectorKeys, home: string): Promise<LoginRegistry> {
  return createAccountRegistry({ env, keys, auth: null, home });
}

/**
 * Przeprowadza logowanie konta w protokole OAuth: rozpoczyna procedurę, prezentuje adres
 * autoryzacji, przyjmuje kod od Operatora, wymienia go na poświadczenie, zapisuje konto w rejestrze
 * oraz ustawia je jako aktywne dla wskazanej grupy sesji.
 *
 * @param options Parametry logowania: źródło środowiska, nazwa i etykieta konta, grupa sesji,
 *   katalog domowy, interfejs wejścia i wyjścia oraz opcjonalne zależności wstrzykiwane.
 * @returns Wynik logowania ze znacznikiem powodzenia oraz komunikatem przeznaczonym dla Operatora.
 * @remarks Błędna nazwa konta oraz brak konfiguracji identyfikatora klienta OAuth kończą procedurę
 *   komunikatem bez nawiązywania połączenia; wejście i wyjście stanowią efekt uboczny funkcji.
 */
async function runLogin(options: LoginOptions): Promise<LoginOutcome> {
  const name = options.name.trim() === "" ? "default" : options.name.trim();
  if (!validAccountName(name)) return { ok: false, message: `invalid account name: ${name}` };
  const keys = readSectorKeys(options.env);
  const home = options.home ?? homedir();
  const createFlow = options.deps?.createFlow ?? defaultFlow;
  const createRegistry = options.deps?.createRegistry ?? defaultRegistry;
  const flow = createFlow(options.env, keys, home);
  if (!flow) return { ok: false, message: "OAuth login requires DANACO_OAUTH_CLIENT_ID." };
  try {
    const start = await flow.begin(name, options.label);
    options.io.write(`Otwórz adres w przeglądarce i zaloguj się:\n${start.url}\n`);
    options.io.write(`Następnie wklej kod pokazany po powrocie (postać kod#stan). Stan wygasa ${start.expires_at}.\n`);
    const code = (await options.io.prompt("kod: ")).trim();
    if (code === "") return { ok: false, message: "Nie podano kodu; logowanie przerwane." };
    const done = await flow.complete(code);
    const registry = await createRegistry(options.env, keys, home);
    await registry.add(
      {
        name: done.name,
        kind: "oauth",
        ...(done.label !== undefined && { label: done.label }),
        ...(done.credentialsPath !== undefined && { credentialsPath: done.credentialsPath }),
      },
      done.credential,
    );
    const group = options.group ?? "default";
    await registry.switchTo(group, done.name);
    return { ok: true, message: `Zalogowano konto ${done.name}; aktywne dla grupy ${group}.` };
  } catch (failure) {
    return { ok: false, message: `Logowanie nie powiodło się: ${failure instanceof Error ? failure.message : String(failure)}` };
  }
}

export { runLogin };
export type { LoginIo, LoginFlow, LoginRegistry, LoginDeps, LoginOptions, LoginOutcome };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
