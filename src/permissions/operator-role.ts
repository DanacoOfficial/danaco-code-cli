// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Rola Operatora wywołań narzędzi natywnych: nadaje ją wyłącznie atestacja kanału wydana przez kod Code CLI.

import type { Native } from "../tools/native/index.ts";
import type { Receipt } from "../tools/native/core/index.ts";

type OperatorChannelKind = "terminal" | "sdk" | "window";

interface OperatorChannel {
  kind: OperatorChannelKind;
  account: string;
}

interface OperatorAttestation {
  readonly kind: OperatorChannelKind;
  readonly account: string;
}

const CHANNEL_KINDS: readonly OperatorChannelKind[] = ["terminal", "sdk", "window"];
const ISSUED = new WeakSet<object>();

class OperatorRoleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OperatorRoleError";
  }
}

/** Wywołuje wyłącznie warstwa kanału Code CLI po poświadczeniu nadawcy. */
function attestOperatorChannel(channel: OperatorChannel): OperatorAttestation {
  if (!CHANNEL_KINDS.includes(channel.kind)) throw new OperatorRoleError("unknown operator channel kind");
  if (channel.account.trim() === "") throw new OperatorRoleError("the operator channel has no session account");
  const attestation: OperatorAttestation = Object.freeze({ kind: channel.kind, account: channel.account });
  ISSUED.add(attestation);
  return attestation;
}

function isOperatorAttestation(value: unknown): value is OperatorAttestation {
  return typeof value === "object" && value !== null && ISSUED.has(value);
}

function revokeOperatorAttestation(attestation: OperatorAttestation): void {
  ISSUED.delete(attestation);
}

/** Rola Operatora rdzenia (trzeci argument `Executor.submit`) wymaga ważnego poświadczenia. */
function submitAsOperator(native: Pick<Native, "operator">, attestation: unknown, tool: string, input: unknown): Receipt {
  if (!isOperatorAttestation(attestation)) throw new OperatorRoleError("the operator role requires an attested channel of Code CLI");
  return native.operator(tool, input);
}

function submitAsAgent(native: Pick<Native, "submit">, tool: string, input: unknown): Receipt {
  return native.submit(tool, input);
}

export { OperatorRoleError, attestOperatorChannel, isOperatorAttestation, revokeOperatorAttestation, submitAsAgent, submitAsOperator };
export type { OperatorAttestation, OperatorChannel, OperatorChannelKind };
