// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/native/media/transcript.test.ts
// Responsibility:   Testy składania słów z jednostek modelu mowy oraz rozpoznawania języka transkrypcji w sześciu językach.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, test } from "bun:test";
import { detectLanguage } from "@danaco-code-cli/engine/tools/native/media/language.ts";
import { tokensToWords } from "@danaco-code-cli/engine/tools/native/media/transcript.ts";

function tokens(parts: string[]): Array<{ text: string; startS: number; endS: number; confidence: number }> {
  return parts.map((text, index) => ({ text, startS: index * 0.1, endS: index * 0.1 + 0.1, confidence: 0.9 }));
}

describe("składanie słów z jednostek modelu mowy", () => {
  test("jednostka złożona z samego odstępu rozdziela słowo od następujących po niej cyfr", () => {
    const words = tokensToWords(tokens([" od", " ", "1", "2", " do", " ", "1", "5", " mar", "ca"]), 0);
    expect(words.map((word) => word.text)).toEqual(["od", "12", "do", "15", "marca"]);
  });

  test("jednostki bez odstępu są dołączane do bieżącego słowa, a pewność słowa jest najniższa z jednostek", () => {
    const words = tokensToWords([{ text: " Bar", startS: 0, endS: 0.1, confidence: 0.9 }, { text: "dzo", startS: 0.1, endS: 0.2, confidence: 0.6 }], 5);
    expect(words).toEqual([{ text: "Bardzo", startS: 5, endS: 5.2, confidence: 0.6 }]);
  });

  test("znak odstępu z modelu sentencepiece otwiera nowe słowo, a jednostki puste są pomijane", () => {
    const words = tokensToWords(tokens(["▁Dzień", "▁dobry", "", "▁"]), 0);
    expect(words.map((word) => word.text)).toEqual(["Dzień", "dobry"]);
  });
});

describe("rozpoznawanie języka transkrypcji", () => {
  const samples: Record<string, string> = {
    pl: "Dzień dobry, tu Anna z biura podróży. Dzwonię w sprawie pana rezerwacji hotelu i to jest bardzo ważne.",
    en: "Good morning, this is Anna from the travel agency and I am calling about the reservation for you.",
    de: "Guten Morgen, hier spricht Anna vom Reisebüro und ich rufe wegen der Hotelreservierung an, die nicht fehlt.",
    fr: "Bonjour, ici Anna de l'agence de voyage et je vous appelle pour la réservation qui est dans le dossier.",
    ru: "Добрый день, это Анна из туристического агентства, и я звоню по поводу вашего бронирования гостиницы в Москве.",
    uk: "Добрий день, це Анна з туристичного агентства, і я телефоную щодо вашого бронювання готелю в Києві.",
  };

  test.each(Object.entries(samples))("rozpoznaje język %s", (language, text) => {
    expect(detectLanguage(text).language).toBe(language);
  });

  test("odróżnia ukraiński od rosyjskiego po literach, gdy słowa funkcyjne są wspólne", () => {
    expect(detectLanguage("Це вже не те, що було, і я не знаю, як це було б").language).toBe("uk");
    expect(detectLanguage("Это ещё не то, что было, и я не знаю, как это было бы").language).toBe("ru");
  });

  test("zbyt krótki tekst albo tekst bez słów funkcyjnych daje język nierozpoznany", () => {
    expect(detectLanguage("tak").language).toBe("und");
    expect(detectLanguage("zxcv qwer asdf uiop hjkl").language).toBe("und");
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
