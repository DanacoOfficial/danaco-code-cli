// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/ssh-session/ssh-fixture.ts
// Responsibility:   Moduł wspólny testów pracy przez SSH: uruchamia tymczasowy serwer OpenSSH na porcie lokalnym w katalogu tworzonym na czas testu, przygotowuje klucze, konfigurację klienta, program ssh z własną konfiguracją oraz zastępczy plik Code CLI dla hosta. Serwer, katalog i wszystkie procesy znikają po wywołaniu metody `stop`.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SSHD = "/usr/sbin/sshd";

/** Zastępczy Code CLI dla hosta: obsługuje `--version` i protokół usługi w wierszach JSON. */
function stubSource(version: string): string {
  return [
    "#!/bin/sh",
    `VERSION="${version}"`,
    'if [ "$1" = "--version" ]; then echo "Danaco Code $VERSION"; exit 0; fi',
    'if [ "$1" = "-p" ]; then echo "wydruk: $*"; exit 3; fi',
    'echo $$ > "$HOME/stub-$VERSION.pid"',
    'KEY=no; [ -n "$DANACO_CODE_CLI_ACCESS_KEY" ] && KEY=yes',
    'ARGS=$(printf "%s " "$@")',
    'echo "baner szumu, który nie jest wierszem JSON"',
    'printf \'{"type":"system","subtype":"init","session_id":"sesja-1","uuid":"u0","has_key":"%s","target":"%s","args":"%s","cwd":"%s","key_value":"%s"}\\n\' "$KEY" "$DANACO_CODE_CLI_REMOTE_TARGET" "$ARGS" "$PWD" "$DANACO_CODE_CLI_ACCESS_KEY"',
    "while IFS= read -r line; do",
    '  id=$(printf "%s" "$line" | sed -n \'s/.*"request_id":"\\([^"]*\\)".*/\\1/p\')',
    '  case "$line" in',
    '    *\'"subtype":"end_session"\'*) printf \'{"type":"control_response","response":{"subtype":"success","request_id":"%s"}}\\n\' "$id"; exit 0 ;;',
    '    *\'"subtype":"interrupt"\'*) printf \'{"type":"control_response","response":{"subtype":"success","request_id":"%s"}}\\n\' "$id" ;;',
    '    *\'"type":"control_request"\'*) printf \'{"type":"control_response","response":{"subtype":"success","request_id":"%s","response":{"echo":true}}}\\n\' "$id" ;;',
    String.raw`    *'uzyj-narzedzia'*) printf '{"type":"control_request","request_id":"perm-1","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"ls"},"tool_use_id":"t1"}}\n'; IFS= read -r answer; case "$answer" in *'"behavior":"allow"'*) d=allow ;; *) d=deny ;; esac; printf '{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"decyzja: %s"}]},"parent_tool_use_id":null,"uuid":"a2","session_id":"sesja-1"}\n' "$d"; printf '{"type":"result","subtype":"success","is_error":false,"num_turns":1,"result":"ok","total_cost_usd":0,"uuid":"r2","session_id":"sesja-1"}\n' ;;`,
    '    *\'"type":"user"\'*) printf \'{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"odpowiedź hosta"}]},"parent_tool_use_id":null,"uuid":"a1","session_id":"sesja-1"}\\n\'; printf \'{"type":"result","subtype":"success","is_error":false,"num_turns":1,"result":"odpowiedź hosta","total_cost_usd":0,"uuid":"r1","session_id":"sesja-1"}\\n\' ;;',
    "  esac",
    "done",
    "exit 0",
    "",
  ].join("\n");
}

/** Interfejs opisuje działające środowisko testowe: serwer SSH, katalog hosta i programy pomocnicze. */
interface SshFixture {
  readonly root: string;
  readonly home: string;
  readonly userHome: string;
  readonly port: number;
  readonly sshProgram: string;
  readonly controlDirectory: string;
  writeStub(path: string, version: string): void;
  pretendHost(system: string, machine: string): void;
  stopServer(): void;
  startServer(): Promise<void>;
  stop(): void;
}

/**
 * Sprawdza, czy w środowisku jest serwer OpenSSH, który da się uruchomić bez uprawnień administratora.
 *
 * @returns Wartość prawda, gdy plik serwera i generator kluczy istnieją.
 */
function sshdAvailable(): boolean {
  return existsSync(SSHD) && Bun.which("ssh-keygen") !== null && Bun.which("ssh") !== null;
}

async function run(command: string[]): Promise<void> {
  const process = Bun.spawn(command, { stdin: "ignore", stdout: "ignore", stderr: "pipe" });
  const [error, code] = await Promise.all([new Response(process.stderr).text(), process.exited]);
  if (code !== 0) throw new Error(`${command.join(" ")}: ${error}`);
}

/**
 * Uruchamia tymczasowy serwer SSH. Katalog domowy hosta wskazuje zmienna HOME ustawiona przez serwer, więc instalacja
 * Code CLI trafia do katalogu testu, a nie do katalogu domowego użytkownika uruchamiającego test.
 *
 * @returns Środowisko testowe z metodą `stop`, która zatrzymuje serwer i usuwa katalog.
 */
async function startOnce(roots: string[]): Promise<SshFixture> {
  const root = mkdtempSync("/tmp/dc-");
  roots.push(root);
  const home = join(root, "home");
  const userHome = join(root, "user");
  mkdirSync(home, { recursive: true });
  mkdirSync(join(userHome, ".ssh"), { recursive: true });
  chmodSync(root, 0o700);
  await run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", join(root, "host_key")]);
  await run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", join(root, "client_key")]);
  await run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", join(root, "other_key")]);
  writeFileSync(join(root, "authorized_keys"), readFileSync(join(root, "client_key.pub")));
  chmodSync(join(root, "authorized_keys"), 0o600);
  const probe = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const port = probe.port;
  probe.stop(true);
  writeFileSync(
    join(root, "sshd_config"),
    [
      `Port ${port}`,
      "ListenAddress 127.0.0.1",
      `HostKey ${join(root, "host_key")}`,
      `PidFile ${join(root, "sshd.pid")}`,
      `AuthorizedKeysFile ${join(root, "authorized_keys")}`,
      "PasswordAuthentication no",
      "KbdInteractiveAuthentication no",
      "UsePAM no",
      "StrictModes no",
      `SetEnv HOME=${home} PATH=${join(root, "fakebin")}:/usr/local/bin:/usr/bin:/bin`,
      "",
    ].join("\n"),
  );
  mkdirSync(join(root, "fakebin"));
  const fakeUname = join(root, "fakebin", "uname");
  writeFileSync(fakeUname, `#!/bin/sh\nf="${root}/uname_$1"\nif [ -f "$f" ]; then cat "$f"; else exec /usr/bin/uname "$@"; fi\n`);
  chmodSync(fakeUname, 0o755);
  const user = process.env["USER"] ?? Bun.spawnSync(["id", "-un"]).stdout.toString().trim();
  const common = [`  HostName 127.0.0.1`, `  Port ${port}`, `  User ${user}`, "  IdentitiesOnly yes", "  LogLevel ERROR"];
  writeFileSync(
    join(root, "ssh_config"),
    [
      "Host proba",
      ...common,
      `  IdentityFile ${join(root, "client_key")}`,
      "  StrictHostKeyChecking accept-new",
      `  UserKnownHostsFile ${join(root, "known_hosts")}`,
      "Host zlykey",
      ...common,
      `  IdentityFile ${join(root, "other_key")}`,
      "  StrictHostKeyChecking accept-new",
      `  UserKnownHostsFile ${join(root, "known_hosts")}`,
      "Host obcy",
      ...common,
      `  IdentityFile ${join(root, "client_key")}`,
      "  StrictHostKeyChecking yes",
      `  UserKnownHostsFile ${join(root, "pusty_known_hosts")}`,
      "",
    ].join("\n"),
  );
  writeFileSync(join(userHome, ".ssh", "config"), readFileSync(join(root, "ssh_config")));
  const sshProgram = join(root, "ssh");
  writeFileSync(sshProgram, `#!/bin/sh\nexec ssh -F ${join(root, "ssh_config")} "$@"\n`);
  chmodSync(sshProgram, 0o755);
  const startServer = async (): Promise<void> => {
    rmSync(join(root, "sshd.pid"), { force: true });
    await run([SSHD, "-f", join(root, "sshd_config"), "-E", join(root, "sshd.log")]);
    for (let attempt = 0; attempt < 50 && !existsSync(join(root, "sshd.pid")); attempt++) await Bun.sleep(100);
    if (!existsSync(join(root, "sshd.pid"))) throw new Error("serwer SSH nie wystartował");
  };
  await startServer();
  const controlDirectory = join(root, "c");
  const stopServer = (): void => {
    try {
      const pid = Number(readFileSync(join(root, "sshd.pid"), "utf8").trim());
      if (pid > 0) process.kill(pid);
    } catch {
      // Serwer mógł zostać zatrzymany wcześniej.
    }
  };
  return {
    root,
    home,
    userHome,
    port,
    sshProgram,
    controlDirectory,
    writeStub(path, version) {
      mkdirSync(join(path, ".."), { recursive: true });
      writeFileSync(path, stubSource(version));
      chmodSync(path, 0o755);
    },
    pretendHost(system, machine) {
      writeFileSync(join(root, "uname_-s"), `${system}\n`);
      writeFileSync(join(root, "uname_-m"), `${machine}\n`);
    },
    stopServer,
    startServer,
    stop() {
      stopServer();
      for (const name of readdirSync(home)) if (name.endsWith(".pid")) killStub(join(home, name));
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/**
 * Uruchamia tymczasowy serwer SSH i ponawia próbę z nowym portem, gdy wybrany port zajmie w międzyczasie inny proces.
 *
 * @returns Środowisko testowe z metodą `stop`, która zatrzymuje serwer i usuwa katalog.
 */
async function startSshFixture(): Promise<SshFixture> {
  let failure: unknown;
  for (let attempt = 0; attempt < 5; attempt++) {
    const roots: string[] = [];
    try {
      return await startOnce(roots);
    } catch (error) {
      failure = error;
      for (const root of roots) rmSync(root, { recursive: true, force: true });
    }
  }
  throw failure;
}

/**
 * Przerywa proces zastępczego Code CLI zapisany w pliku z identyfikatorem procesu.
 *
 * @param pidFile Ścieżka pliku z identyfikatorem procesu.
 */
function killStub(pidFile: string): void {
  try {
    process.kill(Number(readFileSync(pidFile, "utf8").trim()), "SIGKILL");
  } catch {
    // Proces mógł zakończyć się wcześniej.
  }
}

/**
 * Sprawdza, czy proces o danym identyfikatorze istnieje.
 *
 * @param pid Identyfikator procesu.
 * @returns Wartość prawda, gdy proces działa.
 */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export { sshdAvailable, startSshFixture, stubSource, killStub, alive };
export type { SshFixture };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
