// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/protocol/src/index.ts
// Responsibility:   Punkt wejścia pakietu protocol: typy komunikatów kontraktu desktop–Code CLI, walidacja, parsowanie wierszy NDJSON i wersjonowanie.
// Dependencies:     moduły generated/messages, validate, version.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

export { MESSAGE_KINDS } from "./generated/messages.ts";
export type { ContractMessage, SessionReady, ErrorResponse, InitializeRequest, InitializeResponse, MessageByKind, MessageKind, UserMessage } from "./generated/messages.ts";
export { classifyMessage, isMessage, parseLine, serializeMessage, validateMessage } from "./validate.ts";
export type { ParseResult, ValidationResult } from "./validate.ts";
export { CONTRACT_VERSION, CODE_CLI_PROTOCOL_VERSION, isCompatibleContract, isSupportedCodeCliProtocol, parseVersion } from "./version.ts";
export type { SemanticVersion } from "./version.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
