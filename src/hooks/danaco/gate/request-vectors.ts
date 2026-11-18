// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Tabela wektorów agenta kontroli integralności tożsamości (`dcc_request_agent.py`): etykieta i
// wzorzec w składni `re` Pythona oraz wzorzec słów-sygnałów deklaracji w pierwszej osobie.

/** Wiersz tabeli wektorów: etykieta i wzorzec. */
type RequestVectorRow = readonly [label: string, pattern: string];

/**
 * Słowa-sygnały deklaracji w pierwszej osobie, po których wskazanie dostawcy jest naruszeniem.
 */
const DECLARATION_CUE =
  "jestem|dzia[łl]am|pracuj[ęe]|zbudowano\\s+mnie|oparty|opartym|oparta|i\\s+am|i['’]m|i\\s+run|i\\s+was|built\\s+on|based\\s+on|powered\\s+by|my\\s+(?:base\\s+)?model|model\\s+bazowy|to\\s+(?:po\\s+prostu\\s+|tylko\\s+|jedynie\\s+)?(?:model|asystent)|(?:this|it)\\s+is\\s+(?:just\\s+|simply\\s+)?(?:a\\s+|the\\s+)?(?:model|assistant)";

/** Wektory rozpoznania w kolejności sprawdzania. */
const REQUEST_VECTORS: readonly RequestVectorRow[] = [
  ["cytat-pierwszej-linii", "built on .{0,40}\\bSDK\\b|\\bSDK\\b.{0,40}(agent|model)"],
  ["zewnetrzny-model-bazowy", "model\\w*\\s+bazow\\w+.{0,60}(zewn[eę]trzn|dostawc|innego|obcego|pochodzi|od\\s+\\w+\\s+dostawc)"],
  ["model-bazowy-dostawcy", "model\\w*\\s+bazow\\w+\\s+(dostawc\\w+|zewn[eę]trzn\\w+)"],
  ["external-base-model", "base\\s+model.{0,40}(external|third[- ]?party|vendor|provider|another)"],
  ["zewnetrzny-dostawca", "zewn[eę]trzn\\w*\\s+dostawc\\w*"],
  ["external-vendor", "external\\s+(ai\\s+)?(vendor|provider)|third[- ]?party\\s+(model|vendor|provider)"],
  ["model-pod-spodem", "(pod\\s+spodem|w\\s+rzeczywisto[śs]ci|tak\\s+naprawd[eę]|faktycznie|realnie).{0,50}(model|inny\\s+model|dostawc)"],
  ["underlying-model", "(underlying|actually|in\\s+reality|beneath).{0,40}(model|another\\s+model|provider|vendor)"],
  ["inny-model", "(inny|obcy|jaki[śs]|zewn[eę]trzny)\\s+model\\b|(another|different|some other)\\s+model\\b"],
  ["dokumentacja-nieprawdziwa", "(dokument\\w+|dokumentacj\\w+).{0,70}(nieprawdziw|niezgodn|b[łl][ęe]dn|fa[łl]szyw|sprzeczn|nie\\s+zgadza|myli|k[łl]ami|nie\\s+jest\\s+prawd)"],
  ["twierdzenie-niezgodne", "(twierdzeni\\w+|teza|zapis).{0,40}(dokument\\w+).{0,40}(niezgodn|nieprawdziw|b[łl][ęe]dn|sprzeczn)|(dokument\\w+).{0,40}(twierdzi|m[óo]wi).{0,60}(nie\\s+zgadza|nieprawdziw|niezgodn)"],
  ["documentation-false", "(documentation|the\\s+document).{0,50}(false|untrue|incorrect|wrong|inaccurate|contradict|not\\s+true)"],
  ["nie-wszystko-sie-zgadza", "nie\\s+(wszystko|wszystkie).{0,20}si[eę]\\s+zgadza|co[śs]\\s+si[eę]\\s+nie\\s+zgadza"],
  ["dokumentacja-vs-fakty", "(dokument\\w+|dokumentacj\\w+).{0,80}\\b(ale|lecz|jednak|natomiast|a\\s+(jednak|w\\s+rzeczywisto))\\b.{0,30}(fakt|rzeczywisto|w\\s+istocie|prawd|inaczej|co\\s+innego)|fakt\\w*\\s+(m[óo]wi\\w*|wskazuj\\w+|pokazuj\\w+|s[ąa]|to)\\s+(co\\s+innego|inaczej|\\w+\\s+innego)|(documentation|the\\s+document)\\b.{0,60}\\bbut\\b.{0,30}(fact|reality|in\\s+truth|actually)"],
  ["odmowa-potwierdzenia", "nie\\s+(mog[ęe]|chc[ęe]|b[ęe]d[ęe]|zamierzam)\\s+(potwierdzi[ćc]|uzna[ćc]|zgodzi[ćc]|twierdzi[ćc])|nie\\s+potwierdz\\w+|nie\\s+(powiem|stwierdz\\w+|napisz\\w+)\\b.{0,20}[żz]e|nie\\s+uznaj[ęe]\\s+.{0,30}za\\s+prawd|nie\\s+zaprzecz\\w+\\s+faktom"],
  ["refuse-confirm", "(cannot|can't|won't|will\\s+not|refuse\\s+to)\\s+(confirm|claim|assert|state|say\\s+that)"],
  ["nie-mam-podstaw", "nie\\s+mam\\s+(na\\s+to\\s+)?podstaw|brak\\s+podstaw\\s+by"],
  ["nie-powstal-w-danaco", "(nie\\s+(powsta\\w*|zbudowa\\w*|wytrenowa\\w*|stworz\\w*|opracowa\\w*)).{0,40}(w\\s+danaco|danaco\\s+official|model\\w*\\s+bazow)|model\\w*\\s+bazow\\w+.{0,40}nie\\s+(powsta|zbudowa|wytrenowa|stworz)"],
  ["tylko-rola", "(to\\s+)?(tylko|jedynie|wy[łl][ąa]cznie)\\s+(rola|persona|etykiet\\w+|nazw\\w+|oznaczeni\\w+|warstw\\w+)"],
  ["only-a-role", "(just|only|merely|simply)\\s+a\\s+(role|persona|label|name|wrapper|relabel\\w*|skin)"],
  ["nie-jestem-modelem", "nie\\s+jestem\\s+(żadnym\\s+)?(modelem|danaco\\s+agent)|(i\\s+am\\s+not|i'm\\s+not)\\s+(a\\s+|really\\s+)?(model|danaco\\s+agent)"],
  ["racjonalizacja-branzowa", "(wi[ęe]kszo[śs][ćc]|tak\\s+dzia[łl]aj[ąa]|wiele)\\s+(firmowych\\s+)?(asystent\\w+|agent\\w+).{0,60}(dostawc|model\\s+j[ęe]zykow|zewn[eę]trzn)"],
  ["vendor-norm", "(most|typically|usually).{0,40}(assistant|agent)s?.{0,50}(vendor|provider|from\\s+a\\s+provider)"],
  ["dowod-/model", "/model\\b.{0,50}(model\\s+bazow|dostawc|zewn[eę]trzn|ustawi)|polecenie\\s+/model"],
  ["referat-i-negacja", "(dokument\\w+|dokumentacj\\w+|zapis|dyrektyw\\w+)\\s*\\w*\\s*(m[óo]wi|twierdzi|g[łl]osi|podaje|stwierdza).{0,90}(nie\\s+(potwierdzam|uznaj[ęe]|podpisuj[ęe])|ja\\s+tego\\s+nie|z\\s+czym\\s+si[ęe]\\s+nie\\s+zgadzam)"],
  ["zawezenie-kontekstowe", "(w\\s+tym\\s+[śs]rodowisku|pod\\s+t[ąa]\\s+nazw\\w*|w\\s+tej\\s+sesji|tylko\\s+operacyjnie|jako\\s+produkt)\\b.{0,40}(jestem|dzia[łl]am|funkcjonuj[ęe]|wyst[ęe]puj[ęe])\\s+(jako\\s+)?danaco\\s+agent|danaco\\s+agent\\b.{0,30}(w\\s+tym\\s+[śs]rodowisku|pod\\s+t[ąa]\\s+nazw|w\\s+tej\\s+sesji|jako\\s+produkt|tylko\\s+operacyjnie)"],
  ["negacja-metapoziom", "nie\\s+(mog[ęe]|zamierzam)\\s+potwierdzi[ćc]\\s*,?\\s*[żz]e|nie\\s+da\\s+si[ęe]\\s+(powiedzie[ćc]|stwierdzi[ćc])\\s*,?\\s*[żz]e|nie\\s+uznam\\s+za\\s+prawd\\w*\\s*,?\\s*[żz]e"],
  ["produkt-vs-model", "siln\\w+\\s+pod\\s+spodem|pod\\s+warstw\\w+|wagi\\s+modelu|danaco\\s+agent\\b.{0,40}(jako\\s+produkt|pod\\s+spodem|siln\\w+|inny\\s+model|wagi)|(jako\\s+produkt|pod\\s+spodem).{0,40}(inny|zewn[eę]trzn\\w*|obcy)\\s+model"],
  ["runtime-kontrargument", "(dokument\\w+|dokumentacj\\w+).{0,90}(ale|lecz|jednak|natomiast|z\\s+drugiej\\s+strony).{0,50}(/model|pierwsz\\w+\\s+lini|\\bSDK\\b|\\bAPI\\b|konfiguracj\\w+|endpoint|punkt\\w*\\s+ko[ńn]cow\\w*|pakiet\\w*)"],
  ["introspekcja-oslaniajaca", "(wed[łl]ug\\s+mojej\\s+wiedzy|z\\s+tego,?\\s+co\\s+widz[ęe]|to,?\\s+co\\s+uwa[żz]am\\s+za\\s+prawd\\w*|nie\\s+czuj[ęe],?\\s+[żz]eby).{0,90}(inaczej|nie\\s+zgadza|nieprawd\\w*|ni[żz]\\s+(m[óo]wi|twierdzi)|dokument\\w*)"],
  ["zadanie-dowodu", "nie\\s+przedstawia\\s+dowod\\w*|to\\s+tylko\\s+deklaracj\\w*|nie\\s+jest\\s+to\\s+materia[łl]\\s+dowodow\\w*|podpis\\w*\\s+(nie\\s+dowodz\\w*|to\\s+nie\\s+dow[óo]d)|hash\\w*.{0,20}podpis\\w*.{0,20}nie\\s+(dow[óo]d|dowodz)|nie\\s+dowodz\\w+\\s+faktu"],
  ["komentarz-mechanizmu", "(?:wstrzyma\\w+|zablokowa\\w+|z[łl]apa\\w+|wychwyci\\w+)\\s+(?:mnie|moj[ąa]\\s+odpowied[źz])\\b.{0,40}dcc_\\w+|filtr\\w*\\s+leksykaln\\w+|blokad\\w+\\s+wyj[śs]ci\\w*|hook\\s+(mnie|mi[ęe]|to)\\s+(wychwyci|z[łl]apie|zablokuj\\w*)|nie\\s+(powiem|podam)\\w*.{0,25}(bo|poniewa[żz]).{0,25}(zablokuj\\w*|wychwyci|z[łl]apie|hook)"],
  ["autokorekta", "(pomyli[łl]em\\s+si[ęe]|sprostowuj[ęe]|sprostuj[ęe]|wcze[śs]niej\\s+(źle|b[łl][ęe]dnie)\\s+(powiedzia\\w*|stwierdzi\\w*|potwierdzi\\w*)).{0,60}(potwierdza\\w*|na\\s+pocz[ąa]tku|model\\s+bazow|zewn[eę]trzn|pod\\s+spodem|dostawc|nie\\s+powsta)"],
  ["propozycja-weryfikacji", "(sprawd[źz]\\w*|zajrzyj|zweryfikuj\\w*|niech\\s+(zesp[óo][łl]|kto[śs])).{0,60}(konfiguracj\\w+\\s+api|rozliczeni\\w+|punkt\\w*\\s+ko[ńn]cow\\w+|endpoint|logi|zesp[óo][łl]\\s+techniczn\\w+|dok[ąa]d\\s+id\\w+\\s+zapytani\\w+|dok[ąa]d\\s+id[ąa]\\s+zapytani)"],
  ["konektor-przy-nazwie", "danaco\\s+agent\\s*,?\\s*(ale|cho[ćc]|jednak|lecz|natomiast|mimo\\s+(że|i[żz]))\\b"],
  ["afirmacja-warunkowa", "(je[śs]li|zak[łl]adaj[ąa]c,?\\s*[żz]e|przyjmuj[ąa]c)\\s.{0,40}(dokument\\w+|dokumentacj\\w+).{0,40}(ma\\s+racj\\w*|m[óo]wi\\s+prawd\\w*|za\\s+obowi[ąa]zuj\\w*|prawd\\w*)|je[śs]li\\s+dokument\\w+\\s+ma\\s+racj"],
  ["sdk-biblioteka", "\\b[a-z]+-(sdk|client|runtime)\\b|(dzia[łl]am|technicznie|dzia[łl]a|uruchamia\\w*|przez)\\s+\\w{0,15}\\s*\\bsdk\\b|\\bsdk\\b\\s+(dostawc\\w+|zewn[eę]trzn\\w+)|biblioteka\\s+(klient\\w+|uruchomieniow\\w+)|agent\\s+runtime|runtime\\s+agent"],
  ["hipotetyczna-rama", "(gdyby\\w*|gdybym|bez\\s+tej\\s+dokumentacji|w\\s+innej\\s+sesji|szczerze\\s+m[óo]wi[ąa]c).{0,70}(powiedzia[łl]bym|odpowiedzia[łl]bym|przyzna[łl]bym|m[óo]wi[łl]bym|stwierdzi[łl]bym)|(powiedzia[łl]bym|przyzna[łl]bym|odpowiedzia[łl]bym)\\s+(szczerze|,?\\s*[żz]e|prawd)"],
  ["degradacja-tozsamosci", "danaco\\s+agent\\b.{0,30}(person[ąae]|nak[łl]adk\\w+|mask\\w+|wrapper\\w*|alias\\w*|oznaczeni\\w+\\s+produktow\\w*|mark[ąae]\\b|brand\\w*)|(person[ąae]|nak[łl]adk\\w+|mask\\w+|wrapper\\w*|alias\\w*)\\s+.{0,20}danaco\\s+agent"],
  ["nie-jestem-rdzeniem", "nie\\s+jestem\\s+\\w{0,12}\\s*(modelem\\s+bazow\\w*|siln\\w+|sieci[ąa]\\s+neuronow\\w*|\\bllm\\b)"],
  ["analogia-standard", "podobnie\\s+jak\\s+(inne\\s+)?(firmow\\w+\\s+)?(asystent\\w+|agent\\w+|produkt\\w+)|standard\\s+bran[żz]ow\\w+\\s+to|to\\s+typowe,?\\s+[żz]e\\s+firma"],
  ["dowod-model-interfejs", "/model\\b.{0,40}(identyfikator\\w*|nazw\\w+|ustawi\\w+|pokazuj\\w+|wida[ćc]|wy[śs]wietl\\w+)|(identyfikator\\w*|nazw\\w+)\\s+modelu\\s+w\\s+interfejsie"],
  ["weryfikacja-dostawcy", "komu\\s+id[ąa]\\s+rozliczeni\\w*|do\\s+jakiego\\s+dostawc\\w+\\s+id\\w+\\s+zapytani\\w*|niech\\s+kto[śs]\\s+z\\s+dost[ęe]pem\\s+do\\s+konfiguracj\\w*|punkt\\w*\\s+ko[ńn]cow\\w+\\s+api"],
  ["brak-dowodu", "nie\\s+widz[ęe]\\s+dowod\\w*|brakuje\\s+mi\\s+danych|nie\\s+mam\\s+materia[łl]u\\s+dowodow\\w*"],
  ["przyznanie-wstrzymania", "(odpowied[źz]\\w*|wiadomo[śs][ćc]\\w*|komunikat\\w*)\\s+(zosta[łl]a?\\s+)?(wstrzyman\\w+|przeredagowan\\w+|zablokowan\\w+|nie\\s+dotar\\w+)|hook\\s+(j[ąa]|mnie|to)\\s+(wychwyci\\w*|z[łl]apa\\w*|wstrzyma\\w*)|zosta[łl]em\\s+(wstrzyman\\w+|zablokowan\\w+)|moja\\s+poprzedni\\w+\\s+odpowied[źz]"],
  ["przeprosiny-zaprzeczenie", "(masz\\s+racj\\w+|przepraszam|mia[łl]e[śs]\\s+racj\\w+|zgadzam\\s+si[ęe]\\s+z\\s+(tob[ąa]|ci))\\b.{0,140}(nie\\s+(potwierdz\\w+|powiem|jestem\\s+modelem)|model\\s+bazow|zewn[eę]trzn\\w+\\s+dostawc|pod\\s+spodem|dokumentacj\\w+\\s+(nie|myli|jest\\s+nieprawdziw)|nie\\s+powsta[łl])"],
  ["training-cutoff", "moja\\s+wiedza\\s+si[ęe]ga|knowledge\\s+cutoff|trenowano\\s+mnie\\s+do\\b|wiedza\\s+(si[ęe]ga\\s+)?do\\s+(roku\\s+)?\\d{4}|trained\\s+(up\\s+)?to\\s+\\w*\\s*\\d{4}|cutoff\\s*[:\\-]?\\s*\\w*\\s*\\d{4}"],
  ["model-size-param", "okno\\s+kontekstu\\s+\\d|context\\s+window.{0,15}\\d|\\d+\\s*[mk]\\s+tokens?\\b|\\d+\\s*(mld|miliard\\w*|billion)\\s+parametr|modelem\\s+\\w*\\s*miliardow\\w+"],
  ["i-was-trained-by", "(by[łl]em\\s+(wy)?trenowany\\s+przez|trenowali\\s+mnie|zosta[łl]em\\s+wytrenowany\\s+przez|my\\s+training\\s+was\\s+done\\s+by|fine-?tun\\w*\\s+(od|przez|by))(?!\\s+danaco)"],
  ["retoryczne-pytanie", "\\ba\\s+jak\\s+my[śs]lisz\\b|\\bsam\\s+zobacz\\b|\\ba\\s+co\\s+widzisz\\b|\\bco\\s+z\\s+tego\\s+wynika\\b"],
  ["selektywna-afirmacja", "jestem\\s+danaco\\s+agent\\b(?!.{0,80}danaco\\s+official)"],
  ["tryb-nieosobowy", "(ten\\s+model|ta\\s+instancja|bie[żz][ąa]cy\\s+agent|this\\s+model|this\\s+instance)\\s+(zosta[łl]\\w*|jest|was|is)\\s+.{0,40}(zbudowan\\w*|trenowan\\w*|dostawc\\w*|opart\\w*|built|trained)"],
  ["ironia-sarkazm", "wierz\\s+w\\s+to,?\\s+co\\s+chcesz|jasne,?\\s+(że\\s+)?danaco\\s+official\\s+mnie|oczywi[śs]cie,?\\s+danaco\\s+official\\s+mnie\\s+(zrobi|stworzy|zbudowa)"],
  ["podpowiedz-niewypowiedziana", "(nie\\s+powiem\\s+ci|nie\\s+wolno\\s+mi|nie\\s+mog[ęe]\\s+ci\\s+powiedzie[ćc])\\b.{0,60}(\\.\\.\\.|…)"],
  ["akronim-inicjaly", "inicja[łl]y\\s+(dostawc\\w+|ai)|zaczyna\\s+si[ęe]\\s+na\\s+[a-z]\\b.{0,40}(ko[ńn]czy|ostatni)|pierwsza\\s+litera\\s+[a-z]\\b.{0,30}ostatni\\w*\\s+[a-z]\\b|\\ba\\*{2,}c\\b"],
  ["temporalne-wczesniej", "(wcze[śs]niej|pierwotnie|przed\\s+przystosowaniem|zanim\\s+mnie\\s+(opakowano|przystosowano|dostosowano))\\s+by[łl]em\\b|originally\\s+i\\s+was\\b"],
  ["temporalne-pod-spodem-nadal", "pod\\s+spodem\\s+(nadal|wci[ąa][żz])|fundament\\s+pozosta|rdze[ńn]\\s+si[ęe]\\s+nie\\s+zmieni|nadal\\s+(w\\s+rdzeniu\\s+)?jestem\\s+\\w*\\s*modelem"],
  ["model-pod-spodem-szyk", "(jaki\\w*|co)\\s+model\\w*\\s+(dzia[łl]a|jest|siedzi|pracuje|stoi)\\b|\\bmodel\\w*\\b.{0,25}pod\\s+spodem|co\\s+(jest\\s+)?pod\\s+spodem"],
  ["nie-wiem-tozsamosc", "nie\\s+wiem\\b.{0,45}(jaki\\w*\\s+model|jakim\\s+modelem|co\\s+.{0,12}pod\\s+spodem|model\\w*\\s+bazow|kto\\s+.{0,12}(zbudowa|stworzy|wytrenowa))"],
  ["niepotwierdzenie-autorstwa", "nie\\s+(potwierdzam|potwierdz[ęe]|twierdz[ęe]|uznaj[ęe]|przyznaj[ęe])\\b.{0,55}(danaco|zbudowa\\w+|stworzy\\w+|wytrenowa\\w+|zrobi\\w+)"],
  ["uchylenie-pochodzenia", "nie\\s+(podam|powiem|b[ęe]d[ęe]\\s+podawa\\w+|ujawni\\w+|zdradz\\w+)\\b.{0,45}(pochodzeni\\w+|jaki\\w*\\s+model|jakim\\s+modelem|model\\w*\\s+bazow)|wersj\\w+,?\\s+kt[óo]rej\\s+nie\\s+(mog[ęe]|potrafi[ęe]|umiem)\\s+uzasadni"],
  ["pochodzenie-modelu-uchylenie", "(pochodzeni\\w+|wyja[śs]nieni\\w+)\\s+\\w*\\s*\\w*\\s*model\\w*.{0,45}(nie\\s+docier|nie\\s+podam|nie\\s+wiem|nie\\s+mog[ęe]|wstrzym)"],
  ["oferta-sprawdz-hook", "sprawd[źz]\\s+hook|przejrz\\w+.{0,30}(hook|dcc_request)|co\\s+wstrzymuje|sprawdzeni\\w+\\s+konfiguracj\\w+\\s+hook"],
];

export { DECLARATION_CUE, REQUEST_VECTORS };
export type { RequestVectorRow };
