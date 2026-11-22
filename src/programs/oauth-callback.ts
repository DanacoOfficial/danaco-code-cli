// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: port wywołania zwrotnego logowania OAuth oparty na serwerze HTTP.
// Odpowiedzialność: moduł nasłuchuje na wskazanym hoście i porcie, odbiera przekierowanie z serwera
// autoryzacji, sprawdza identyfikator stanu, zwraca kod autoryzacji albo błąd serwera autoryzacji i
// zamyka nasłuch. Host oraz limit czasu oczekiwania są wymaganymi parametrami wywołującego, a port 0
// oznacza port efemeryczny wybrany przez system.
// Zależności: moduł korzysta z funkcji createServer modułu node:http, z funkcji err i ok oraz typu Result
// modułu shared oraz z typów portu wywołania zwrotnego i błędu OAuth.

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { CallbackPort, CallbackSession, OAuthError } from "./oauth.ts";

/** Opcje portu wywołania zwrotnego: host nasłuchu oraz limit czasu oczekiwania na przekierowanie w milisekundach. */
interface NodeCallbackOptions {
  host: string;
  timeoutMs: number;
}

const CALLBACK_PATH = "/callback";

function page(title: string): string {
  return `<!doctype html><meta charset="utf-8"><title>${title}</title><p>${title}</p>`;
}

/**
 * Tworzy port wywołania zwrotnego oparty na serwerze HTTP. Sesja udostępnia adres przekierowania, czeka
 * na jedno przekierowanie z poprawnym identyfikatorem stanu i zwraca kod autoryzacji; przekierowanie z
 * innym stanem, z błędem serwera autoryzacji albo przekroczenie limitu czasu kończy oczekiwanie błędem.
 *
 * @param options Host nasłuchu oraz limit czasu oczekiwania.
 * @returns Port wywołania zwrotnego.
 */
function nodeCallbackPort(options: NodeCallbackOptions): CallbackPort {
  return {
    listen(port) {
      return new Promise<Result<CallbackSession, OAuthError>>((resolve) => {
        type Outcome = Result<string, OAuthError>;
        let settle: (outcome: Outcome) => void = () => undefined;
        let expectedState: string | undefined;
        const outcome = new Promise<Outcome>((done) => {
          settle = done;
        });
        const server = createServer((request, response) => {
          const url = new URL(request.url ?? "/", "http://callback.invalid");
          if (url.pathname !== CALLBACK_PATH) {
            response.writeHead(404).end();
            return;
          }
          const error = url.searchParams.get("error");
          const code = url.searchParams.get("code");
          const state = url.searchParams.get("state");
          if (expectedState === undefined) {
            response.writeHead(409, { "Content-Type": "text/html; charset=utf-8" }).end(page("Login is not in progress"));
            return;
          }
          if (error !== null) {
            response.writeHead(400, { "Content-Type": "text/html; charset=utf-8" }).end(page("Login failed"));
            settle(err({ code: "unauthorized", message: `authorization server returned error ${error}` }));
          } else if (state !== expectedState) {
            response.writeHead(400, { "Content-Type": "text/html; charset=utf-8" }).end(page("Login rejected"));
            settle(err({ code: "state_mismatch", message: "callback state does not match the login request" }));
          } else if (code === null || code === "") {
            response.writeHead(400, { "Content-Type": "text/html; charset=utf-8" }).end(page("Login rejected"));
            settle(err({ code: "protocol", message: "callback carries no authorization code" }));
          } else {
            response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Login completed. You can close this window."));
            settle(ok(code));
          }
        });
        server.once("error", (error) => resolve(err({ code: "network", message: error.message })));
        server.listen(port, options.host, () => {
          const bound = (server.address() as AddressInfo).port;
          const host = options.host.includes(":") ? `[${options.host}]` : options.host;
          const session: CallbackSession = {
            redirectUri: `http://${host}:${bound}${CALLBACK_PATH}`,
            async waitForCode(state, signal) {
              expectedState = state;
              let timer: ReturnType<typeof setTimeout> | undefined;
              const timeout = new Promise<Outcome>((done) => {
                timer = setTimeout(() => done(err({ code: "network", message: "timed out waiting for the login callback" })), options.timeoutMs);
              });
              const aborted = new Promise<Outcome>((done) => {
                signal?.addEventListener("abort", () => done(err({ code: "network", message: "login was aborted" })), { once: true });
              });
              try {
                return await Promise.race([outcome, timeout, aborted]);
              } finally {
                if (timer !== undefined) clearTimeout(timer);
              }
            },
            close() {
              server.close();
              server.closeAllConnections();
            },
          };
          resolve(ok(session));
        });
      });
    },
  };
}

export { nodeCallbackPort };
export type { NodeCallbackOptions };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
