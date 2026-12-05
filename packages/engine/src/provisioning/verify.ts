// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/provisioning/verify.ts
// Responsibility:   weryfikuje podpis artefaktu komponentu wobec magazynu zaufanych kluczy sektora kryptografii i stosuje politykę akceptacji konfiguracji provisioningu, aby odrzucić komponent bez ważnego podpisu zgodnie z wymogiem obowiązkowej instalacji.
// Dependencies:     crypto/index (weryfikacja podpisu, polityka, magazyn zaufania), provisioning/manifest, provisioning/source.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import { loadTrustStore, policyOutcome, resolveCryptoConfig, verifySignature } from "@danaco-code-cli/crypto/index.ts";
import type { CommandRunner, CryptoConfig, TrustStore, VerifyPolicy, VerifyResult } from "@danaco-code-cli/crypto/index.ts";
import type { EnvSource } from "@danaco-code-cli/config/env.ts";
import type { RequiredComponent } from "./manifest.ts";
import type { ProvisioningConfig } from "./source.ts";

/**
 * Kontekst weryfikacji podpisów komponentów: polityka akceptacji, konfiguracja kryptografii,
 * magazyn zaufanych kluczy publicznych oraz opcjonalny runner poleceń zewnętrznych weryfikatorów.
 */
interface VerificationContext {
  readonly policy: VerifyPolicy;
  readonly cryptoConfig: CryptoConfig;
  readonly trustStore: TrustStore;
  readonly runner?: CommandRunner;
}

/**
 * Wynik weryfikacji podpisu pojedynczego komponentu wraz z rozstrzygnięciem polityki akceptacji.
 */
interface ComponentVerification {
  readonly accepted: boolean;
  readonly valid: boolean;
  readonly trusted: boolean;
  readonly warn: boolean;
  readonly keyId: string | undefined;
  readonly reason: string;
}

/**
 * Buduje kontekst weryfikacji na podstawie konfiguracji provisioningu i środowiska. Konfiguracja i
 * magazyn zaufania pochodzą z sektora kryptografii, dzięki czemu polityki zaufania są wspólne.
 *
 * @param config Rozwiązana konfiguracja sektora provisioningu dostarczająca politykę akceptacji.
 * @param env Źródło zmiennych środowiskowych; domyślnie środowisko procesu.
 * @param runner Opcjonalny runner poleceń dla weryfikatorów korzystających z narzędzi zewnętrznych.
 * @returns Gotowy kontekst weryfikacji podpisów komponentów.
 */
async function resolveVerification(config: ProvisioningConfig, env: EnvSource = processEnvironment(), runner?: CommandRunner): Promise<VerificationContext> {
  const cryptoConfig = resolveCryptoConfig(env);
  const trustStore = await loadTrustStore(cryptoConfig);
  return {
    policy: config.verifyPolicy,
    cryptoConfig,
    trustStore,
    ...(runner !== undefined ? { runner } : {}),
  };
}

function absentSignatureResult(): VerifyResult {
  return { valid: false, trusted: false, keyId: undefined, algorithm: "ed25519", reason: "komponent nie zawiera podpisu" };
}

/**
 * Weryfikuje podpis artefaktu komponentu i stosuje politykę akceptacji kontekstu. Przy braku
 * podpisu komponent jest traktowany jako niezweryfikowany, a o odrzuceniu rozstrzyga
 * polityka: tryb wymagający blokuje komponent bez ważnego podpisu.
 *
 * @param bytes Zawartość artefaktu, której podpis podlega weryfikacji.
 * @param component Opis komponentu z opcjonalnym podpisem, algorytmem i identyfikatorem klucza.
 * @param context Kontekst weryfikacji z polityką, konfiguracją i magazynem zaufania.
 * @returns Wynik weryfikacji z rozstrzygnięciem akceptacji wynikającym z polityki.
 */
async function verifyComponentSignature(bytes: Uint8Array, component: RequiredComponent, context: VerificationContext): Promise<ComponentVerification> {
  const result = component.signature === undefined
    ? absentSignatureResult()
    : await verifySignature({
        algorithm: component.signatureAlgorithm ?? context.cryptoConfig.signAlgorithm,
        data: bytes,
        signature: component.signature,
        config: context.cryptoConfig,
        trustStore: context.trustStore,
        ...(component.signatureKeyId !== undefined ? { keyId: component.signatureKeyId } : {}),
        ...(context.runner !== undefined ? { runner: context.runner } : {}),
      });
  const outcome = policyOutcome(context.policy, result);
  return {
    accepted: outcome.accepted,
    valid: result.valid,
    trusted: result.trusted,
    warn: outcome.warn,
    keyId: result.keyId,
    reason: result.reason,
  };
}

export { resolveVerification, verifyComponentSignature };
export type { VerificationContext, ComponentVerification };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
