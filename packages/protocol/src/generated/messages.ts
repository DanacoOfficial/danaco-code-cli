// @generated przez tools/contracts/generate-protocol.ts z contracts/schemas/desktop-engine.schema.json; nie należy edytować ręcznie.
// Zmianę wprowadza się w kontrakcie i uruchamia `bun tools/contracts/generate-protocol.ts --write`.

/** Wersja kontraktu połączenia aplikacji desktop z silnikiem (Semantic Versioning). */
const CONTRACT_VERSION = "1.0.0";

/** Wersja protokołu wierszy JSON zgłaszana przez silnik w komunikacie gotowości. */
const ENGINE_PROTOCOL_VERSION = "1";

/** Rodzaje komunikatów kontraktu. */
const MESSAGE_KINDS = ["initialize_request","initialize_response","error_response","engine_ready","user_message"] as const;

/** Rodzaj komunikatu kontraktu. */
type MessageKind = (typeof MESSAGE_KINDS)[number];

/** Żądanie uzgodnienia wysyłane przez aplikację desktop zaraz po uruchomieniu silnika. */
interface InitializeRequest {
  type: "control_request";
  request_id: string;
  request: {
    subtype: "initialize";
  };
}

/** Pozytywna odpowiedź silnika na żądanie uzgodnienia: wykaz poleceń, agentów, styl wyjścia i modele. */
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

/** Odpowiedź błędu silnika na żądanie sterujące. */
interface ErrorResponse {
  type: "control_response";
  response: {
    subtype: "error";
    request_id: string;
    error: string;
    error_code?: string;
  };
}

/** Komunikat gotowości silnika: pierwszy wiersz wyjścia, wysyłany po starcie sesji. */
interface EngineReady {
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

/** Wiadomość użytkownika przekazywana silnikowi do wykonania tury. */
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
  engine_ready: EngineReady;
  user_message: UserMessage;
}

/** Dowolny komunikat kontraktu. */
type ContractMessage = InitializeRequest | InitializeResponse | ErrorResponse | EngineReady | UserMessage;

/** Schemat kontraktu: definicje komunikatów używane przez walidator w czasie działania. */
const SCHEMA_DEFINITIONS = {
  "initialize_request": {
    "description": "Żądanie uzgodnienia wysyłane przez aplikację desktop zaraz po uruchomieniu silnika.",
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
    "description": "Pozytywna odpowiedź silnika na żądanie uzgodnienia: wykaz poleceń, agentów, styl wyjścia i modele.",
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
    "description": "Odpowiedź błędu silnika na żądanie sterujące.",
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
  "engine_ready": {
    "description": "Komunikat gotowości silnika: pierwszy wiersz wyjścia, wysyłany po starcie sesji.",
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
    "description": "Wiadomość użytkownika przekazywana silnikowi do wykonania tury.",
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

export { CONTRACT_VERSION, ENGINE_PROTOCOL_VERSION, MESSAGE_KINDS, SCHEMA_DEFINITIONS };
export type { ContractMessage, MessageByKind, MessageKind, InitializeRequest, InitializeResponse, ErrorResponse, EngineReady, UserMessage };
