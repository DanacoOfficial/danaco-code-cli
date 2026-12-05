// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/protocol/src/version.ts
// Responsibility:   Wersjonowanie kontraktu desktop–Code CLI: parsowanie wersji Semantic Versioning, zgodność wersji kontraktu i zgodność wersji protokołu zgłaszanej przez Code CLI.
// Dependencies:     moduł generated/messages.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { CONTRACT_VERSION, CODE_CLI_PROTOCOL_VERSION } from "./generated/messages.ts";

/** To rozłożona wersja Semantic Versioning. */
interface SemanticVersion {
  major: number;
  minor: number;
  patch: number;
}

/** To wzorzec wersji `MAJOR.MINOR.PATCH` bez przyrostków. */
const VERSION_PATTERN = /^(\d+)\.(\d+)\.(\d+)$/;

/**
 * Rozkłada wersję `MAJOR.MINOR.PATCH`.
 *
 * @param text Zapis wersji.
 * @returns Rozłożona wersja albo `undefined`, gdy zapis ma inną postać.
 */
function parseVersion(text: string): SemanticVersion | undefined {
  const match = VERSION_PATTERN.exec(text.trim());
  if (match === null) return undefined;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

/**
 * Sprawdza zgodność wersji kontraktu aplikacji z wersją, którą deklaruje partner: wersje są zgodne, gdy mają ten sam numer główny,
 * a wersja partnera nie ma wyższego numeru podrzędnego niż wersja aplikacji (partner nie używa komunikatów nieznanych aplikacji).
 *
 * @param own Wersja kontraktu aplikacji.
 * @param peer Wersja kontraktu partnera.
 * @returns Prawda, gdy wersje są zgodne.
 */
function isCompatibleContract(own: string, peer: string): boolean {
  const left = parseVersion(own);
  const right = parseVersion(peer);
  if (left === undefined || right === undefined) return false;
  return left.major === right.major && right.minor <= left.minor;
}

/**
 * Sprawdza, czy wersja protokołu zgłoszona przez Code CLI jest tą, dla której napisano kontrakt.
 *
 * @param reported Wersja protokołu z komunikatu gotowości Code CLI.
 * @returns Prawda, gdy wersja jest równa wersji z kontraktu.
 */
function isSupportedCodeCliProtocol(reported: string): boolean {
  return reported === CODE_CLI_PROTOCOL_VERSION;
}

export { CONTRACT_VERSION, CODE_CLI_PROTOCOL_VERSION, isCompatibleContract, isSupportedCodeCliProtocol, parseVersion };
export type { SemanticVersion };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
