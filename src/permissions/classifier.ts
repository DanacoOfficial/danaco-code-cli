// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł klasyfikatora bezpieczeństwa. Odpowiada za kontrakt automatycznej kontroli
// bezpieczeństwa narzędzia oraz za wariant wyłączony, używany domyślnie.

// --- Kontrakt klasyfikatora i werdykt ---
import type { PermissionRequest } from "./gate.ts";

interface SafetyVerdict {
  approvable: boolean;
  incomplete?: boolean;
  reason?: string;
  suggestions?: string[];
}

interface SafetyClassifier {
  enabled: boolean;
  classify(request: PermissionRequest): Promise<SafetyVerdict>;
}

// --- Wariant wyłączony (domyślny) ---
const disabledClassifier: SafetyClassifier = {
  enabled: false,
  classify: async () => ({ approvable: true }),
};

export { disabledClassifier };
export type { SafetyVerdict, SafetyClassifier };
