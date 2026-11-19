// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Logowanie konta OAuth w powłoce terminala: adres autoryzacji, wklejony kod (kod#stan), wymiana
// na poświadczenie, zapis konta w rejestrze i ustawienie go aktywnym dla grupy sesji.

import { homedir } from "node:os";
import type { EnvSource } from "../config/index.ts";
import { readSectorKeys } from "../sdk/keys.ts";
import type { SectorKeys } from "../sdk/keys.ts";
import { createOAuthLoginFlow } from "../gateway/oauth-login.ts";
import { createAccountRegistry, validAccountName } from "../gateway/account-setup.ts";
import type { AccountCredential, AccountDescriptor } from "../gateway/accounts.ts";

interface LoginIo {
  write(text: string): void;
  prompt(question: string): Promise<string>;
}

// Podzbiór flow OAuth i rejestru kont; spełniają je `OAuthLoginFlow` i `AccountRegistry`.
interface LoginFlow {
  begin(name: string, label?: string): Promise<{ url: string; expires_at: string }>;
  complete(
    code: string,
    state?: string,
  ): Promise<{ name: string; label?: string; credential: AccountCredential; credentialsPath?: string }>;
}

interface LoginRegistry {
  add(descriptor: AccountDescriptor, credential?: AccountCredential): Promise<void>;
  switchTo(group: string, name: string): Promise<void>;
  activeFor(group: string): string | undefined;
}

interface LoginDeps {
  createFlow?: (env: EnvSource, keys: SectorKeys, home: string) => LoginFlow | undefined;
  createRegistry?: (env: EnvSource, keys: SectorKeys, home: string) => Promise<LoginRegistry>;
}

interface LoginOptions {
  env: EnvSource;
  name: string;
  io: LoginIo;
  label?: string;
  group?: string;
  home?: string;
  deps?: LoginDeps;
}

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

// Brak `DANACO_OAUTH_CLIENT_ID` albo błędna nazwa konta kończy się komunikatem bez sięgania do sieci.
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
