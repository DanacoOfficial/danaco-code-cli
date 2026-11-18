// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł treści komunikatów wykrywacza wad kodowania. Odpowiada za dane komunikatów w obu językach
// (angielski i polski): odmowę zapisu i commitu, ostrzeżenie, błąd hooka, składniki raportu oraz
// wskazówkę poprawy dla każdej reguły. Dane mają kształt katalogu komunikatów hooków Danaco.

// --- Dane komunikatów ---
/**
 * Katalog komunikatów wykrywacza w kształcie `{ messages: { klucz: wpis } }`: komunikaty odmów,
 * ostrzeżeń i błędu hooka, składniki raportu (pozycja i liczba pozostałych) oraz wskazówki poprawy
 * per reguła.
 */
const CODE_DEFECTS_MESSAGES = {
  messages: {
    "code_defects.denied": {
      group: "RESOURCES",
      model_en: "Call of `{tool}` for `{file}` rejected: {count} coding defects in the added content. Nothing was written. {details_en} Fix every item and repeat the call.",
      model_pl: "Wywołanie `{tool}` dla `{file}` odrzucone: wad kodowania w dodawanej treści ({count}). Nic nie zapisano. {details_pl} Popraw każdą pozycję i ponów wywołanie.",
    },
    "code_defects.denied_commit": {
      group: "RESOURCES",
      model_en: "Commit rejected: {count} defects in the commit message. Nothing was committed. {details_en} Rewrite the message and repeat the call.",
      model_pl: "Commit odrzucony: wad w treści commitu ({count}). Nic nie zatwierdzono. {details_pl} Przepisz treść i ponów wywołanie.",
    },
    "code_defects.warned": {
      group: "RESOURCES",
      model_en: "Added content of `{file}` has warnings ({count}): {details_en}",
      model_pl: "Dodawana treść `{file}` ma ostrzeżenia ({count}): {details_pl}",
    },
    "code_defects.hook_error": {
      group: "RESOURCES",
      model_en: "Hook `danaco_code_defects_hook` failed ({error}). Tool call not blocked.",
      model_pl: "Hook `danaco_code_defects_hook` zgłosił błąd ({error}). Wywołanie narzędzia nie zostało zablokowane.",
    },

    "code_defects.reminder": {
      group: "RESOURCES",
      model_en: "Coding standard: never invent designations or numbering (codes such as G01 or D-12, steps, phases, decisions, findings); name things by their function. A comment is a full sentence with a subject and a verb that explains the purpose or the reason, not a list of keywords or operations; where the code is clear from its names there is no comment. No figurative words, no language hybrids, no module description template. Leave no commented-out code, diagnostic logs, placeholders or generic names. Output with these defects is stopped while it is received.",
      model_pl: "Standard kodowania: nie wymyślaj oznaczeń ani numeracji (kody typu G01 czy D-12, kroki, etapy, decyzje, ustalenia); nazywaj rzeczy według funkcji. Komentarz to pełne zdanie z podmiotem i orzeczeniem, które wyjaśnia cel albo powód, a nie spis haseł ani lista operacji; gdzie kod jest czytelny z nazw, komentarza nie ma. Bez słów-obrazów, hybryd językowych i szablonu opisu modułu. Nie zostawiaj zakomentowanego kodu, logów diagnostycznych, zaślepek ani nazw ogólnych. Wyjście z tymi wadami jest przerywane już przy odbiorze.",
    },
    "code_defects.item": {
      model_en: "line {line}: {rule}: {hint} (`{excerpt}`)",
      model_pl: "wiersz {line}: {rule}: {hint} (`{excerpt}`)",
    },
    "code_defects.more": {
      model_en: "and {count} more",
      model_pl: "oraz {count} kolejnych",
    },

    "code_defects.rule.label-with-hyphen": {
      model_en: "Invented designation: replace it with a description of the behavior or the name of the function.",
      model_pl: "Wymyślone oznaczenie: zastąp je opisem zachowania albo nazwą funkcji.",
    },
    "code_defects.rule.label-in-position": {
      model_en: "Invented designation used as a label: name the thing by its function instead of a code.",
      model_pl: "Wymyślone oznaczenie użyte jako etykieta: nazwij rzecz jej funkcją zamiast kodem.",
    },
    "code_defects.rule.noun-number": {
      model_en: "Reference by number (step, phase, decision, finding): describe the content instead of pointing at a number.",
      model_pl: "Odwołanie przez numer (krok, etap, decyzja, ustalenie): opisz treść zamiast wskazywać numer.",
    },
    "code_defects.rule.numbered-list-in-comment": {
      model_en: "Numbered list: describe the sequence in a sentence instead of numbering the items.",
      model_pl: "Lista numerowana: opisz kolejność zdaniem zamiast numerować pozycje.",
    },
    "code_defects.rule.identifier-with-label-noun": {
      model_en: "Name built from a noun and a number: name it by what it does.",
      model_pl: "Nazwa z rzeczownika i liczby: nazwij ją według tego, co robi.",
    },
    "code_defects.rule.label-in-file-name": {
      model_en: "File name with an invented designation or a number: name the file by its function.",
      model_pl: "Nazwa pliku z wymyślonym oznaczeniem albo numerem: nazwij plik według funkcji.",
    },
    "code_defects.rule.truncated-comment": {
      model_en: "Comment ends in the middle of a sentence: complete the thought.",
      model_pl: "Komentarz urwany w pół zdania: dokończ myśl.",
    },
    "code_defects.rule.telegraphic-comment": {
      model_en: "Comment too short to explain anything: remove it when it repeats the name, or explain in a full sentence why the code works this way.",
      model_pl: "Komentarz zbyt krótki, by cokolwiek wyjaśniał: usuń go, gdy powtarza nazwę, albo wyjaśnij pełnym zdaniem, dlaczego kod działa w ten sposób.",
    },
    "code_defects.rule.comment-in-logic": {
      model_en: "Comment inside the logic: move the explanation to the comment above the function or remove it.",
      model_pl: "Komentarz w logice: przenieś wyjaśnienie do komentarza nad funkcją albo usuń go.",
    },
    "code_defects.rule.comment-too-long": {
      model_en: "Comment too long: keep only what the reader needs.",
      model_pl: "Komentarz zbyt długi: zostaw tylko to, czego potrzebuje czytelnik.",
    },
    "code_defects.rule.comment-line-too-long": {
      model_en: "Comment line longer than the line limit: break it.",
      model_pl: "Wiersz komentarza dłuższy niż limit wiersza: podziel go.",
    },
    "code_defects.rule.commented-out-code": {
      model_en: "Commented-out code: delete it, version control keeps the history.",
      model_pl: "Zakomentowany kod: usuń go, historię zachowuje kontrola wersji.",
    },
    "code_defects.rule.debug-log": {
      model_en: "Diagnostic log left in the code: remove it.",
      model_pl: "Log diagnostyczny w kodzie: usuń go.",
    },
    "code_defects.rule.placeholder-marker": {
      model_en: "Placeholder or work marker: finish the work or remove the marker.",
      model_pl: "Zaślepka albo znacznik prac: dokończ pracę albo usuń znacznik.",
    },
    "code_defects.rule.verbless-comment": {
      model_en: "Comment without a predicate, a list of keywords instead of a sentence: write a full sentence with a subject and a verb that explains the purpose or the reason.",
      model_pl: "Komentarz bez orzeczenia, spis haseł zamiast zdania: napisz pełne zdanie z podmiotem i orzeczeniem, które wyjaśnia cel albo powód.",
    },
    "code_defects.rule.enumeration-comment": {
      model_en: "Comment as an enumeration after a colon without a predicate: replace the list of operations with a sentence that explains why the code exists.",
      model_pl: "Komentarz-wyliczanka po dwukropku bez orzeczenia: zamiast listy operacji napisz zdanie, które wyjaśnia, po co ten kod istnieje.",
    },
    "code_defects.rule.module-template": {
      model_en: "Mechanical module description template (Module X. Responsible for): describe in one or two sentences why the file exists and what is not obvious from its code.",
      model_pl: "Mechaniczny szablon opisu modułu („Moduł X. Odpowiada za”): opisz jednym lub dwoma zdaniami, po co plik istnieje i co nie wynika z jego kodu.",
    },
    "code_defects.rule.image-word": {
      model_en: "Figurative word or language hybrid: use the term from documentation and standards or describe the thing directly.",
      model_pl: "Słowo-obraz albo hybryda językowa: użyj terminu z dokumentacji i norm albo opisz rzecz wprost.",
    },
    "code_defects.rule.comment-share": {
      model_en: "Comments take more than the allowed share of the file: remove comments that repeat the code and keep only those that explain the reason.",
      model_pl: "Komentarze zajmują więcej niż dozwolony udział pliku: usuń komentarze powtarzające kod, zostaw tylko te, które wyjaśniają powód.",
    },
    "code_defects.rule.generic-name": {
      model_en: "Generic name: name it by its role.",
      model_pl: "Nazwa ogólna: nazwij ją według roli.",
    },
  },
};

export { CODE_DEFECTS_MESSAGES };
