// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wbudowanego handlera pojedynczego testu Danaco (odpowiednik `danaco-single-test-hook`).
// Odpowiada za zakaz powtarzania tego samego testu na niezmienionym kodzie. Zachowanie odtworzone
// z dokumentacji, nie z kodu usługi.

// --- Stan ostatniego testu i bramka powtórzenia ---
import { allow, deny } from "./outcome.ts";
import type { DanacoHookOutcome } from "./outcome.ts";

/** Stan ostatniego uruchomienia testu: polecenie oraz skrót kodu, na którym go uruchomiono. */
interface SingleTestState {
  command: string;
  codeHash: string;
}

/**
 * Odmawia, gdy to samo polecenie testu uruchomiono na kodzie o tym samym skrócie. Brak poprzedniego
 * stanu oraz zmiana polecenia albo skrótu kodu przepuszczają.
 */
function singleTestGate(command: string, last: SingleTestState | undefined, currentCodeHash: string): DanacoHookOutcome {
  if (last === undefined) return allow();
  if (last.command === command && last.codeHash === currentCodeHash)
    return deny("[DANACO_RESOURCES_NOTICE] The same test already ran on unchanged code; change the code or the test.", "repeated test");
  return allow();
}

export { singleTestGate };
export type { SingleTestState };
