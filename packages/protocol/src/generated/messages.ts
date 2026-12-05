// @generated przez tools/contracts/generate-protocol.ts z contracts/schemas/desktop-code-cli.schema.json; nie należy edytować ręcznie.
// Zmianę wprowadza się w kontrakcie i uruchamia `bun tools/contracts/generate-protocol.ts --write`.

/** Wersja kontraktu połączenia aplikacji desktop z Code CLI (Semantic Versioning). */
const CONTRACT_VERSION = "1.0.0";

/** Wersja protokołu wierszy JSON zgłaszana przez Code CLI w komunikacie gotowości. */
const CODE_CLI_PROTOCOL_VERSION = "1";

/** Rodzaje komunikatów kontraktu. */
const MESSAGE_KINDS = ["initialize_request","initialize_response","error_response","session_ready","user_message"] as const;

/** Rodzaj komunikatu kontraktu. */
type MessageKind = (typeof MESSAGE_KINDS)[number];

/** Żądanie uzgodnienia wysyłane przez aplikację desktop zaraz po uruchomieniu Code CLI. */
interface InitializeRequest {
  type: "control_request";
  request_id: string;
  request: {
    subtype: "initialize";
  };
}

/** Pozytywna odpowiedź Code CLI na żądanie uzgodnienia: wykaz poleceń, agentów, styl wyjścia i modele. */
interface InitializeResponse {
  type: "control_response";
  response: {
    subtype: "success";
    request_id: string;
    response: {
      commands: unknown[];
      agents: unknown[];
      output_style: string;
      models: unknown[];
    };
  };
}

/** Odpowiedź błędu Code CLI na żądanie sterujące. */
interface ErrorResponse {
  type: "control_response";
  response: {
    subtype: "error";
    request_id: string;
    error: string;
    error_code?: string;
  };
}

/** Komunikat gotowości Code CLI: pierwszy wiersz wyjścia, wysyłany po starcie sesji. */
interface SessionReady {
  type: "system";
  subtype: "init";
  protocol_version: string;
  danaco_code_version: string;
  session_id: string;
  cwd?: string;
  model: string;
  permissionMode?: string;
  tools: string[];
}

/** Wiadomość użytkownika przekazywana Code CLI do wykonania tury. */
interface UserMessage {
  type: "user";
  message: {
    role: "user";
    content: string;
  };
  parent_tool_use_id: null;
  session_id?: string;
}

/** Odwzorowanie rodzaju komunikatu na jego typ. */
interface MessageByKind {
  initialize_request: InitializeRequest;
  initialize_response: InitializeResponse;
  error_response: ErrorResponse;
  session_ready: SessionReady;
  user_message: UserMessage;
}

/** Dowolny komunikat kontraktu. */
type ContractMessage = InitializeRequest | InitializeResponse | ErrorResponse | SessionReady | UserMessage;

/** Schemat kontraktu: definicje komunikatów używane przez walidator w czasie działania. */
const SCHEMA_DEFINITIONS = {
  "initialize_request": {
    "description": "Żądanie uzgodnienia wysyłane przez aplikację desktop zaraz po uruchomieniu Code CLI.",
    "type": "object",
    "required": [
      "type",
      "request_id",
      "request"
    ],
    "properties": {
      "type": {
        "const": "control_request"
      },
      "request_id": {
        "type": "string",
        "minLength": 1
      },
      "request": {
        "type": "object",
        "required": [
          "subtype"
        ],
        "properties": {
          "subtype": {
            "const": "initialize"
          }
        }
      }
    }
  },
  "initialize_response": {
    "description": "Pozytywna odpowiedź Code CLI na żądanie uzgodnienia: wykaz poleceń, agentów, styl wyjścia i modele.",
    "type": "object",
    "required": [
      "type",
      "response"
    ],
    "properties": {
      "type": {
        "const": "control_response"
      },
      "response": {
        "type": "object",
        "required": [
          "subtype",
          "request_id",
          "response"
        ],
        "properties": {
          "subtype": {
            "const": "success"
          },
          "request_id": {
            "type": "string",
            "minLength": 1
          },
          "response": {
            "type": "object",
            "required": [
              "commands",
              "agents",
              "output_style",
              "models"
            ],
            "properties": {
              "commands": {
                "type": "array"
              },
              "agents": {
                "type": "array"
              },
              "output_style": {
                "type": "string"
              },
              "models": {
                "type": "array"
              }
            }
          }
        }
      }
    }
  },
  "error_response": {
    "description": "Odpowiedź błędu Code CLI na żądanie sterujące.",
    "type": "object",
    "required": [
      "type",
      "response"
    ],
    "properties": {
      "type": {
        "const": "control_response"
      },
      "response": {
        "type": "object",
        "required": [
          "subtype",
          "request_id",
          "error"
        ],
        "properties": {
          "subtype": {
            "const": "error"
          },
          "request_id": {
            "type": "string",
            "minLength": 1
          },
          "error": {
            "type": "string",
            "minLength": 1
          },
          "error_code": {
            "type": "string"
          }
        }
      }
    }
  },
  "session_ready": {
    "description": "Komunikat gotowości Code CLI: pierwszy wiersz wyjścia, wysyłany po starcie sesji.",
    "type": "object",
    "required": [
      "type",
      "subtype",
      "protocol_version",
      "danaco_code_version",
      "session_id",
      "model",
      "tools"
    ],
    "properties": {
      "type": {
        "const": "system"
      },
      "subtype": {
        "const": "init"
      },
      "protocol_version": {
        "type": "string",
        "minLength": 1
      },
      "danaco_code_version": {
        "type": "string",
        "minLength": 1
      },
      "session_id": {
        "type": "string",
        "minLength": 1
      },
      "cwd": {
        "type": "string"
      },
      "model": {
        "type": "string"
      },
      "permissionMode": {
        "type": "string"
      },
      "tools": {
        "type": "array",
        "items": {
          "type": "string"
        }
      }
    }
  },
  "user_message": {
    "description": "Wiadomość użytkownika przekazywana Code CLI do wykonania tury.",
    "type": "object",
    "required": [
      "type",
      "message",
      "parent_tool_use_id"
    ],
    "properties": {
      "type": {
        "const": "user"
      },
      "message": {
        "type": "object",
        "required": [
          "role",
          "content"
        ],
        "properties": {
          "role": {
            "const": "user"
          },
          "content": {
            "type": "string",
            "minLength": 1
          }
        }
      },
      "parent_tool_use_id": {
        "type": "null"
      },
      "session_id": {
        "type": "string"
      }
    }
  }
} as const;

export { CONTRACT_VERSION, CODE_CLI_PROTOCOL_VERSION, MESSAGE_KINDS, SCHEMA_DEFINITIONS };
export type { ContractMessage, MessageByKind, MessageKind, InitializeRequest, InitializeResponse, ErrorResponse, SessionReady, UserMessage };
