// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: gateway/user-session (sektor bramy Danaco Code).
// Odpowiedzialność: moduł udostępnia sesję użytkownika Danaco dla trybu zdalnego bramy. Sesja ma
//   kształt rejestru kont, którego oczekuje fasada sesji Code CLI, ale nie przechowuje żadnego konta:
//   poświadczenie użytkownika Danaco nie jest rejestrowane, nie jest utrwalane i nie trafia do puli.
//   Źródło uwierzytelnienia sesji zwraca poświadczenie wyłącznie w odrębnym wariancie ścieżki
//   użytkownika Danaco, wysyłanym do bramy jako nagłówek Authorization typu Bearer.
// Zależności: rejestr kont sektora bramy (typ bazowy i magazyn stanu w pamięci), typ źródła
//   uwierzytelnienia sektora SDK oraz typ poświadczenia użytkownika sektora auth.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { DanacoUserCredential } from "../auth/user-credential.ts";
import type { AuthSource } from "../sdk/transport.ts";
import { AccountRegistry, MemoryStateStore } from "./local/index.ts";

/** Nazwa aktywnego wpisu sesji użytkownika; wpis nie jest kontem rejestru, lecz oznaczeniem sesji. */
const USER_SESSION_NAME = "danaco-user";

/**
 * Sesja użytkownika Danaco w trybie zdalnym bramy. Rejestr pozostaje pusty: lista kont, ich
 * poświadczenia i pula dostawcy nie uczestniczą w trybie zdalnym. Metoda `activeFor` informuje
 * wyłącznie, że sesja ma poświadczenie, a metoda `authSourceFor` zwraca źródło ścieżki użytkownika.
 */
class UserSessionRegistry extends AccountRegistry {
  readonly #credential: DanacoUserCredential;

  /**
   * Tworzy sesję użytkownika.
   *
   * @param credential Poświadczenie użytkownika Danaco wobec bramy.
   */
  constructor(credential: DanacoUserCredential) {
    super({ store: new MemoryStateStore(), createCredential: () => undefined });
    this.#credential = credential;
  }

  /** Zwraca poświadczenie użytkownika, na którym oparta jest sesja. */
  get userCredential(): DanacoUserCredential {
    return this.#credential;
  }

  /** Sesja z poświadczeniem jest aktywna w każdej grupie. */
  override activeFor(_group: string): string | undefined {
    return USER_SESSION_NAME;
  }

  /**
   * Zwraca źródło uwierzytelnienia dla transportu. Każda próba czyta aktualny token użytkownika, a
   * unieważnienie wymusza jego odświeżenie. Ścieżka ma wariant `danacoUser`, więc nagłówek x-api-key
   * ani rodzaje poświadczeń dostawcy nie występują.
   */
  override authSourceFor(_group: string): AuthSource & { lastAccount(): string | undefined } {
    const credential = this.#credential;
    return {
      usesTokenCache: credential.usesTokenCache,
      path: async () => ({ kind: "danacoUser", token: await credential.getToken() }),
      invalidate: () => credential.invalidate(),
      lastAccount: () => USER_SESSION_NAME,
    };
  }
}

export { UserSessionRegistry, USER_SESSION_NAME };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
