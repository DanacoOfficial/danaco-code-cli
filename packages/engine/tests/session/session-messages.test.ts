// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/session/session-messages.test.ts
// Responsibility:   Testy języka komunikatów sesji: tekst angielski domyślnie i polski po ustawieniu języka procesu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { useLanguage } from "@danaco-code-cli/i18n/catalog.ts";
import { nothingToResume } from "@danaco-code-cli/engine/session/launch.ts";
import { snapshotMissing } from "@danaco-code-cli/engine/session/rewind.ts";
import { resumedText } from "@danaco-code-cli/engine/session/switch.ts";

afterEach(() => useLanguage("en"));

test("session messages are english by default", () => {
  expect(nothingToResume()).toBe("No conversations found to resume.");
  expect(snapshotMissing()).toBe("The selected snapshot was not found");
  expect(resumedText("s-1", "plan")).toBe("Resumed session s-1 (plan).");
  expect(resumedText("s-1", undefined)).toBe("Resumed session s-1.");
});

test("session messages follow the process language", () => {
  useLanguage("pl");
  expect(nothingToResume()).toBe("Brak rozmów do wznowienia.");
  expect(snapshotMissing()).toBe("Nie znaleziono wybranego punktu przywracania");
  expect(resumedText("s-1", "plan")).toBe("Wznowiono sesję s-1 (plan).");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
