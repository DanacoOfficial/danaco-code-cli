// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/ssh-session/units.test.ts
// Responsibility:   Testy jednostkowe pracy przez SSH bez serwera: rozpoznawanie zapisu hosta, odczyt wykazu hostów z konfiguracji SSH (z dołączanymi plikami i symbolami wieloznacznymi), wybór hosta z listy, flagi wiersza poleceń, rozpoznawanie przyczyn błędów z wyjścia programu ssh, wersja programu ssh, polecenie zdalne z sekretami i selektor trybu w protokole usługi.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, test } from "bun:test";
import { buildRemoteArguments, extractSshFlags, sshRunKind } from "@danaco-code-cli/engine/ssh-session/arguments.ts";
import { RowQueue, withoutSessionFlags } from "@danaco-code-cli/engine/ssh-session/channel.ts";
import type { HostChannel } from "@danaco-code-cli/engine/ssh-session/channel.ts";
import { runRelay, splitLines } from "@danaco-code-cli/engine/ssh-session/relay.ts";
import { isConfiguredHost, listConfiguredHosts, matchesHostPatterns } from "@danaco-code-cli/engine/ssh-session/config-hosts.ts";
import { buildRemoteCommand } from "@danaco-code-cli/engine/ssh-session/connection.ts";
import { classifySshFailure, opensshIsSupported, parseOpensshVersion } from "@danaco-code-cli/engine/ssh-session/errors.ts";
import { hostEnginePath, hostTargetOf } from "@danaco-code-cli/engine/ssh-session/host-engine.ts";
import { parseHostSpec } from "@danaco-code-cli/engine/ssh-session/host-spec.ts";
import { chooseHost } from "@danaco-code-cli/engine/ssh-session/picker.ts";
import { createExecutionSelector, parseExecution } from "@danaco-code-cli/engine/ssh-session/selector.ts";
import { describeInput, firstLine } from "@danaco-code-cli/engine/ssh-session/terminal.ts";

const CONFIG = [
  "# komentarz",
  "Host *",
  "  ServerAliveInterval 30",
  "Host serwer1 serwer2",
  "  HostName 10.0.0.5",
  "  User deploy",
  "  Port 2222",
  'Host "z spacja"',
  "  HostName=zspacja.example.com",
  "Host baza-* !baza-test",
  "  User admin",
  "Match host cos",
  "  User nikt",
  "Include dolaczony",
].join("\n");

function reader(files: Record<string, string>): (path: string) => string | undefined {
  return (path) => files[path];
}

describe("zapis hosta", () => {
  test("nazwa wpisu z konfiguracji jest aliasem, a zapis z adresem, użytkownikiem lub portem adresem", () => {
    expect(parseHostSpec("serwer1")).toMatchObject({ kind: "alias", sshArguments: ["serwer1"] });
    expect(parseHostSpec("deploy@host.example.com")).toMatchObject({ kind: "address", user: "deploy", sshArguments: ["deploy@host.example.com"] });
    expect(parseHostSpec("host.example.com:2222")).toMatchObject({ kind: "address", port: 2222, sshArguments: ["-p", "2222", "host.example.com"] });
    expect(parseHostSpec("u@[::1]:2200")).toMatchObject({ kind: "address", port: 2200, sshArguments: ["-p", "2200", "u@::1"] });
    expect(parseHostSpec("10.0.0.1")).toMatchObject({ kind: "address" });
  });

  test("zapisy z myślnikiem na początku, znakami sterującymi, pustym użytkownikiem i złym portem są odrzucane", () => {
    for (const bad of ["", "-oProxyCommand=x", "a b", "a;b", "u@", "@h", "h:99999", "h:0", "h$(x)", "a'b"]) {
      expect(() => parseHostSpec(bad)).toThrow();
    }
    try {
      parseHostSpec("-oProxyCommand=x");
    } catch (error) {
      expect((error as { code: string }).code).toBe("ERR_SSH_HOST_INVALID");
    }
  });
});

describe("konfiguracja SSH użytkownika", () => {
  const files = { "/h/.ssh/config": CONFIG, "/h/.ssh/dolaczony": "Host dodatkowy\n  HostName d.example.com\n" };

  test("wykaz zawiera wpisy z nazwami konkretnymi wraz z HostName, User i Port oraz pliki dołączone", () => {
    const hosts = listConfiguredHosts("/h", reader(files));
    expect(hosts.map((host) => host.alias)).toEqual(["serwer1", "serwer2", "z spacja", "dodatkowy"]);
    expect(hosts[0]).toEqual({ alias: "serwer1", hostName: "10.0.0.5", user: "deploy", port: 2222 });
    expect(hosts[2]?.hostName).toBe("zspacja.example.com");
  });

  test("wzorce z symbolami wieloznacznymi i negacją rozstrzygają obecność nazwy, a sam wzorzec * jej nie rozstrzyga", () => {
    const read = reader({ ...files, "/etc/ssh/ssh_config": "Host systemowy\n" });
    expect(isConfiguredHost("baza-1", "/h", read)).toBe(true);
    expect(isConfiguredHost("baza-test", "/h", read)).toBe(false);
    expect(isConfiguredHost("systemowy", "/h", read)).toBe(true);
    expect(isConfiguredHost("obcy", "/h", read)).toBe(false);
    expect(matchesHostPatterns(["a?c", "!abc"], "abc")).toBe(false);
    expect(matchesHostPatterns(["a?c"], "axc")).toBe(true);
  });

  test("brak pliku konfiguracji daje pusty wykaz", () => {
    expect(listConfiguredHosts("/nie/ma", () => undefined)).toEqual([]);
  });
});

describe("wybór hosta z listy", () => {
  const hosts = [
    { alias: "a", hostName: "a.example.com", user: "u", port: 22 },
    { alias: "b", hostName: undefined, user: undefined, port: undefined },
  ];
  async function pick(answer: string | undefined): Promise<{ result: string | undefined; output: string }> {
    let output = "";
    const result = await chooseHost(hosts, { prompt: async () => answer, write: (text) => void (output += text) });
    return { result, output };
  }

  test("numer wybiera pozycję, nazwa i adres są przyjmowane wprost, a pusta odpowiedź oznacza rezygnację", async () => {
    expect((await pick("2")).result).toBe("b");
    expect((await pick("x@y.example.com:2200")).result).toBe("x@y.example.com:2200");
    expect((await pick("")).result).toBeUndefined();
    expect((await pick(undefined)).result).toBeUndefined();
    expect((await pick("9")).result).toBeUndefined();
    const shown = (await pick("1")).output;
    expect(shown).toContain("1. a  (u@a.example.com:22)");
    expect(shown).toContain("2. b");
  });

  test("pusty wykaz informuje, że w konfiguracji nie ma hostów", async () => {
    let output = "";
    await chooseHost([], { prompt: async () => "", write: (text) => void (output += text) });
    expect(output).toContain("nie ma jeszcze żadnych hostów");
  });
});

describe("flagi wiersza poleceń", () => {
  test("flaga --ssh przyjmuje host osobno, po znaku równości albo bez wartości, a --ssh-dir katalog", () => {
    expect(extractSshFlags(["--ssh", "h", "-p", "x"])).toMatchObject({ present: true, host: "h", rest: ["-p", "x"] });
    expect(extractSshFlags(["--ssh=u@h", "--ssh-dir", "/d"])).toMatchObject({ present: true, host: "u@h", directory: "/d", rest: [] });
    expect(extractSshFlags(["--ssh", "--model", "m"])).toMatchObject({ present: true, host: undefined, rest: ["--model", "m"] });
    expect(extractSshFlags(["--ssh="])).toMatchObject({ present: true, host: undefined });
    expect(extractSshFlags(["-p", "x"]).present).toBe(false);
  });

  test("rodzaj pracy wynika z flag formatu, trybu wydruku i terminala", () => {
    expect(sshRunKind(["--input-format", "stream-json", "--output-format", "stream-json"], false)).toBe("service");
    expect(sshRunKind(["-p", "x"], true)).toBe("print");
    expect(sshRunKind(["napisz", "test"], true)).toBe("print");
    expect(sshRunKind([], false)).toBe("print");
    expect(sshRunKind(["--model", "m"], true)).toBe("terminal");
  });

  test("argumenty dla hosta nie zawierają flag lokalnych, a dla terminala mają flagi protokołu usługi", () => {
    expect(buildRemoteArguments(["--socket", "/s", "--attach-serve", "--model", "m"], "service")).toEqual(["--model", "m"]);
    expect(buildRemoteArguments(["--socket=/s", "--model", "m"], "print")).toEqual(["--model", "m"]);
    expect(buildRemoteArguments(["--model", "m"], "terminal")).toEqual(["--model", "m", "--input-format", "stream-json", "--output-format", "stream-json", "--include-partial-messages"]);
  });

  test("wznowienie po zerwaniu usuwa flagi wyboru sesji", () => {
    expect(withoutSessionFlags(["--resume", "abc", "--model", "m", "-c", "--fork-session", "--session-id", "x"])).toEqual(["--model", "m"]);
  });
});

describe("przyczyny błędów i wersja programu ssh", () => {
  test("wyjście programu ssh jest przypisywane do przyczyn z komunikatem dla użytkownika", () => {
    const cases: [string, string][] = [
      ["Host key verification failed.", "ERR_SSH_HOST_KEY_UNTRUSTED"],
      ["@@@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @@@", "ERR_SSH_HOST_KEY_UNTRUSTED"],
      ["ssh: Could not resolve hostname x: Name or service not known", "ERR_SSH_HOST_UNKNOWN"],
      ["user@h: Permission denied (publickey).", "ERR_SSH_KEY_REJECTED"],
      ["ssh: connect to host h port 22: Connection refused", "ERR_SSH_UNREACHABLE"],
      ["command-line: line 0: Bad configuration option: accept-new", "ERR_SSH_CLIENT_OLD"],
      ["coś nieoczekiwanego", "ERR_SSH_UNREACHABLE"],
    ];
    for (const [text, code] of cases) expect(classifySshFailure(text, "h", "u@h").code).toBe(code as never);
    expect(classifySshFailure("Host key verification failed.", "h", "-p 2200 u@h").message).toContain("ssh -p 2200 u@h");
  });

  test("wersja OpenSSH 7.6 i nowsze jest obsługiwana, starsze nie", () => {
    expect(parseOpensshVersion("OpenSSH_9.6p1 Ubuntu-3ubuntu13, OpenSSL 3.0.13")).toEqual({ major: 9, minor: 6 });
    expect(parseOpensshVersion("OpenSSH_for_Windows_9.5p1, LibreSSL 3.8.2")).toEqual({ major: 9, minor: 5 });
    expect(parseOpensshVersion("Dropbear")).toBeUndefined();
    expect(opensshIsSupported({ major: 7, minor: 6 })).toBe(true);
    expect(opensshIsSupported({ major: 7, minor: 5 })).toBe(false);
    expect(opensshIsSupported({ major: 6, minor: 9 })).toBe(false);
    expect(opensshIsSupported({ major: 10, minor: 0 })).toBe(true);
  });
});

describe("przygotowanie hosta", () => {
  test("cel hosta wynika z systemu i architektury, a nieobsługiwane pary są odrzucane", () => {
    expect(hostTargetOf("Linux", "x86_64")).toBe("linux-x64");
    expect(hostTargetOf("Linux", "aarch64")).toBe("linux-arm64");
    expect(hostTargetOf("Darwin", "arm64")).toBe("darwin-arm64");
    expect(hostTargetOf("Darwin", "x86_64")).toBe("darwin-x64");
    expect(hostTargetOf("FreeBSD", "amd64")).toBeUndefined();
    expect(hostTargetOf("Linux", "riscv64")).toBeUndefined();
    expect(hostEnginePath("/home/u", "1.1.0")).toBe("/users/u/.danaco-code/ssh/1.1.0/danaco-code");
  });

  test("polecenie zdalne czyta sekrety ze standardowego wejścia i nie zawiera ich wartości", () => {
    const command = buildRemoteCommand({ script: "exec prog 'a b'", env: { ZMIENNA: "wartość z 'apostrofem'" }, secretNames: ["DANACO_CODE_CLI_ACCESS_KEY"], secrets: { DANACO_CODE_CLI_ACCESS_KEY: "tajne" }, cwd: "/katalog z spacją" });
    expect(command.startsWith("sh -c ")).toBe(true);
    expect(command).toContain("IFS= read -r DANACO_CODE_CLI_ACCESS_KEY && export DANACO_CODE_CLI_ACCESS_KEY");
    expect(command).toContain("cd '\\''/katalog z spacją'\\''");
    expect(command).not.toContain("tajne");
    expect(() => buildRemoteCommand({ script: "x", env: { "ZŁA NAZWA": "1" } })).toThrow();
  });
});

describe("terminal", () => {
  test("opis wejścia narzędzia i wyniku jest skracany do jednego wiersza", () => {
    expect(describeInput({ command: "ls -la\nwiersz2" })).toBe("ls -la");
    expect(describeInput({ a: 1 })).toBe('{"a":1}');
    expect(describeInput("x".repeat(200)).length).toBe(101);
    expect(firstLine([{ type: "text", text: "\n\nwynik\ndalej" }])).toBe("wynik");
    expect(firstLine("a\nb")).toBe("a");
    expect(firstLine(undefined)).toBe("");
  });
});

describe("selektor trybu w protokole usługi", () => {
  async function drain(iterable: AsyncIterable<string>): Promise<string[]> {
    const lines: string[] = [];
    for await (const line of iterable) lines.push(line);
    return lines;
  }
  async function* source(...lines: string[]): AsyncGenerator<string> {
    for (const line of lines) yield `${line}\n`;
  }

  test("pole execution jest rozpoznawane, a niepoprawne odrzucane", () => {
    expect(parseExecution({ mode: "ssh", host: " h ", directory: "/d" })).toEqual({ mode: "ssh", host: "h", directory: "/d" });
    expect(parseExecution({ mode: "local" })).toEqual({ mode: "local", host: undefined, directory: undefined });
    expect(parseExecution({ mode: "chmura" })).toBeUndefined();
    expect(parseExecution("ssh")).toBeUndefined();
  });

  test("zwykłe wiersze przechodzą bez zmian, wybór ssh kończy wejście lokalne i przekazuje resztę wejścia hostowi", async () => {
    const written: string[] = [];
    const init = JSON.stringify({ type: "control_request", request_id: "i", request: { subtype: "initialize", execution: { mode: "ssh", host: "h" }, systemPrompt: ["x"] } });
    const selector = createExecutionSelector(source('{"type":"user","message":"1"}', init, '{"type":"user","message":"2"}'), { write: (text) => void written.push(text), home: "/nie/ma" });
    expect(await drain(selector.input)).toEqual(['{"type":"user","message":"1"}\n']);
    const handover = selector.handover();
    expect(handover?.selection.host).toBe("h");
    expect(JSON.parse(handover?.initializeLine ?? "{}").request).toEqual({ subtype: "initialize", systemPrompt: ["x"] });
    expect(await drain(handover?.remaining ?? source())).toEqual(['{"type":"user","message":"2"}']);
    expect(written).toEqual([]);
  });

  test("tryb local usuwa pole execution i zostaje w lokalnej pętli, a nieprawidłowy wybór dostaje odpowiedź z błędem", async () => {
    const written: string[] = [];
    const local = JSON.stringify({ type: "control_request", request_id: "l", request: { subtype: "initialize", execution: { mode: "local" } } });
    const bad = JSON.stringify({ type: "control_request", request_id: "b", request: { subtype: "initialize", execution: { mode: "ssh" } } });
    const selector = createExecutionSelector(source(bad, local), { write: (text) => void written.push(text), home: "/nie/ma" });
    const passed = await drain(selector.input);
    expect(passed.length).toBe(1);
    expect(JSON.parse(passed[0] ?? "{}").request).toEqual({ subtype: "initialize" });
    expect(selector.handover()).toBeUndefined();
    expect(written.length).toBe(1);
    expect(JSON.parse(written[0] ?? "{}").response.subtype).toBe("error");
  });
});

describe("przekaźnik wierszy", () => {
  test("fragmenty tekstu i bajtów są dzielone na kompletne wiersze, a niedokończony wiersz trafia na koniec", async () => {
    async function* chunks(): AsyncGenerator<string | Uint8Array> {
      yield '{"a":1}\n{"b"';
      yield new TextEncoder().encode(':2}\r\n{"c":3}');
    }
    const lines: string[] = [];
    for await (const line of splitLines(chunks())) lines.push(line);
    expect(lines).toEqual(['{"a":1}', '{"b":2}', '{"c":3}']);
  });

  test("wiersze aplikacji trafiają na host, wiersze z hosta do aplikacji, a koniec wejścia kończy sesję", async () => {
    const sent: string[] = [];
    const rows = new RowQueue();
    let finish: (code: number) => void = () => undefined;
    const closed = new Promise<number>((resolve) => {
      finish = resolve;
    });
    const channel = {
      rows,
      closed,
      send: (line: string) => void sent.push(line),
      end: async () => {
        rows.close();
        finish(0);
        return 0;
      },
    } as unknown as HostChannel;
    async function* input(): AsyncGenerator<string> {
      yield '{"x":1}';
      yield "   ";
      yield '{"y":2}';
    }
    const written: string[] = [];
    rows.push('{"type":"system"}');
    expect(await runRelay(channel, input(), (text) => void written.push(text))).toBe(0);
    expect(sent).toEqual(['{"x":1}', '{"y":2}']);
    expect(written).toEqual(['{"type":"system"}\n']);
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
