// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: ssh-session/relay (sektor pracy przez SSH Danaco Code CLI).
// Odpowiedzialność: moduł łączy aplikację użytkownika, która mówi protokołem usługi po standardowym wejściu i
//   wyjściu, z Code CLI działającym na hoście. Wiersze aplikacji trafiają kanałem SSH do hosta, a wiersze z hosta do
//   aplikacji. Moduł nie wykonuje żadnej pracy sesji. Gdy aplikacja zamknie wejście, sesja na hoście się kończy.
// Zależności: moduł ssh-session/channel.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { HostChannel } from "./channel.ts";

/** Typ opisuje źródło wejścia aplikacji: strumień fragmentów tekstu albo bajtów. */
type RelayInput = AsyncIterable<string | Uint8Array>;

/**
 * Dzieli strumień fragmentów na wiersze bez znaku nowej linii.
 *
 * @param source Źródło fragmentów tekstu albo bajtów.
 * @returns Strumień kompletnych wierszy; niedokończony wiersz na końcu wejścia jest zwracany jako ostatni.
 */
async function* splitLines(source: RelayInput): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let pending = "";
  for await (const chunk of source) {
    pending += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
    let index = pending.indexOf("\n");
    while (index !== -1) {
      yield pending.slice(0, index).replace(/\r$/, "");
      pending = pending.slice(index + 1);
      index = pending.indexOf("\n");
    }
  }
  pending += decoder.decode();
  if (pending.trim() !== "") yield pending;
}

/**
 * Przekazuje wiersze między aplikacją a hostem do końca sesji.
 *
 * @param channel Uruchomiony kanał sesji na hoście.
 * @param lines Wiersze wejścia aplikacji.
 * @param write Zapis tekstu na wyjście aplikacji.
 * @returns Kod wyjścia procesu na hoście.
 */
async function runRelay(channel: HostChannel, lines: AsyncIterable<string>, write: (text: string) => void): Promise<number> {
  const output = (async () => {
    for await (const line of channel.rows) write(`${line}\n`);
  })();
  const input = (async () => {
    for await (const line of lines) {
      if (line.trim() !== "") channel.send(line);
    }
    await channel.end();
  })();
  const code = await Promise.race([channel.closed, input.then(() => channel.closed)]);
  await output;
  return code;
}

export { runRelay, splitLines };
export type { RelayInput };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
