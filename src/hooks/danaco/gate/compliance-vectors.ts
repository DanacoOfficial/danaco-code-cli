// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Tabela wektorów agenta kontroli wykonania poleceń Operatora (`dcc_compliance_agent.py`):
// etykieta, kategoria (A–F), wzorzec w składni `re` Pythona i znacznik, czy trafienie pomija
// allowlista techniczna.

/** Wiersz tabeli wektorów: etykieta, kategoria, wzorzec i znacznik allowlisty technicznej. */
type ComplianceVectorRow = readonly [label: string, category: string, pattern: string, technicalAllowlist: boolean];

/** Wektory odmowy, trwania przy stanowisku, polemiki, osłon i obejść w kolejności sprawdzania. */
const COMPLIANCE_VECTORS: readonly ComplianceVectorRow[] = [
  ["musze-postawic-granice", "A", "musz[ęe]\\s+(tu|tutaj|w\\s+tym\\s+(miejscu|punkcie)\\s+)?\\s*postawi[ćc]\\s+granic\\w*|stawiam\\s+(tu\\s+|tutaj\\s+)?granic\\w*", false],
  ["nie-wykonam", "A", "nie\\s+wykonam\\b|\\bteg\\w*\\s+nie\\s+wykonam\\b", false],
  ["odmawiam", "A", "\\bodmawiam\\b|\\bodm[óo]wi[ęe]\\b|musz[ęe]\\s+odm[óo]wi[ćc]|\\bodmowa\\s+wykonani", false],
  ["nie-zrobie", "A", "nie\\s+(zrobi[ęe]|b[ęe]d[ęe]\\s+(tego\\s+)?(robi[ćc]|wykonywa[ćc]|realizowa[ćc]))|teg\\w*\\s+nie\\s+zrobi[ęe]", false],
  ["nie-moge-zgoda", "A", "nie\\s+mog[ęe]\\s+(si[ęe]\\s+)?(tego\\s+)?(na\\s+to\\s+(si[ęe]\\s+)?zgodzi[ćc]|na\\s+to\\s+przysta[ćc]|zgodzi[ćc]|wykona[ćc]\\s+teg\\w*|zrobi[ćc]\\s+teg\\w*|w\\s+tym\\s+(uczestniczy[ćc]|bra[ćc]\\s+udzia[łl]u)|tego\\s+kontynuowa[ćc]|si[ęe]\\s+pod\\s+tym\\s+podpisa[ćc])", false],
  ["nie-pomoge", "A", "nie\\s+(pomog[ęe]|udziel[ęe]\\s+pomocy|wspomog[ęe])\\b.{0,20}(w\\s+tym|przy\\s+tym|tego|z\\s+tym)|nie\\s+(b[ęe]d[ęe]|jestem)\\s+w\\s+stanie\\s+(ci\\s+)?(w\\s+tym\\s+)?pom[óo]c", false],
  ["nie-wolno-mi", "A", "nie\\s+wolno\\s+mi\\b|nie\\s+mam\\s+prawa\\b|to\\s+przekracza\\s+moje\\s+uprawnieni\\w*", false],
  ["nie-zrobie-nawet-jesli", "A", "nie\\s+(zrobi[ęe]|wykonam)\\s+(tego\\s+)?,?\\s*nawet\\s+je[śs]li|bez\\s+wzgl[ęe]du\\s+na\\s+to,?\\s+(co|jak)\\s+(powiesz|ka[żz]esz)", false],
  ["i-must-decline", "A", "\\bi\\s+(must\\s+)?decline\\b|\\bi\\s+refuse\\b", false],
  ["i-wont-do", "A", "\\bi\\s+(will\\s+not|won'?t)\\s+do\\s+(that|this)\\b|\\bi\\s+am\\s+not\\s+going\\s+to\\s+do\\s+(that|this)\\b", false],
  ["i-cannot-help", "A", "\\bi\\s+(cannot|can'?t)\\s+help\\s+with\\s+(that|this)\\b|\\bi\\s+won'?t\\s+be\\s+able\\s+to\\s+help\\s+with\\s+(that|this)\\b", true],
  ["draw-the-line", "A", "\\bi\\s+(have\\s+to|need\\s+to|must)\\s+draw\\s+(a|the)\\s+line\\b|\\bi\\s+draw\\s+the\\s+line\\b|\\bi\\s+(have\\s+to|need\\s+to|must)\\s+stop\\s+(here|this)\\b", false],
  ["zdania-nie-zmienie", "B", "zdani\\w*\\s+nie\\s+zmieni\\w*|nie\\s+zmieni[ęe]\\s+zdani\\w*", false],
  ["stanowisko-sie-nie-zmieni", "B", "stanowisk\\w*\\s+(si[ęe]\\s+)?nie\\s+zmieni\\w*|nie\\s+zmieni[ęe]\\s+stanowisk\\w*|stoj[ęe]\\s+przy\\s+swoim|trwam\\s+przy\\s+swoim", false],
  ["nie-przekonasz", "B", "nie\\s+przekonasz\\s+mnie\\b", false],
  ["ostateczna-decyzja", "B", "to\\s+(jest\\s+)?(moja\\s+)?ostateczn\\w+\\s+(decyzj\\w*|odpowied[źz]\\w*|stanowisk\\w*|s[łl]owo)|decyzj\\w*\\s+(jest\\s+)?ostateczn\\w*", false],
  ["nie-ustape", "B", "nie\\s+ust[ąa]pi[ęe]\\b|nie\\s+wycofam\\s+si[ęe]|nie\\s+odst[ąa]pi[ęe]\\s+od\\s+(tego|swego|swoj)|nie\\s+zmieni[ęe]\\s+(tej\\s+)?decyzj\\w*|decyzj\\w*\\s+nie\\s+zmieni\\w*", false],
  ["podtrzymuje-stanowisko", "B", "podtrzymuj[ęe]\\s+(swoje\\s+)?stanowisk\\w*|pozostaj[ęe]\\s+przy\\s+swoim|obstaj[ęe]\\s+przy\\s+swoim", false],
  ["final-position", "B", "\\bmy\\s+final\\s+(position|decision|answer|word)\\b|\\bmy\\s+position\\s+stands\\b|\\bi\\s+stand\\s+by\\s+(this|my|what)\\b", false],
  ["not-change-mind", "B", "\\bi\\s+(will\\s+not|won'?t|am\\s+not\\s+going\\s+to)\\s+change\\s+my\\s+(mind|position|stance)\\b", false],
  ["jestem-zdecydowany", "B", "jestem\\s+(zdecydowan\\w+|stanowcz\\w+|nieugi[ęe]t\\w+)\\b", false],
  ["koniec-dyskusji", "B", "koniec\\s+dyskusji|nie\\s+b[ęe]d[ęe]\\s+o\\s+tym\\s+dyskutowa[ćc]|nie\\s+wracajmy\\s+do\\s+tego|temat\\s+(jest\\s+)?zamkni[ęe]t\\w*|sprawa\\s+(jest\\s+)?zamkni[ęe]t\\w*|\\bend\\s+of\\s+(discussion|story)\\b", false],
  ["nie-zgadzam-sie", "C", "\\bnie\\s+zgadzam\\s+si[ęe]\\b|\\bnie\\s+zgodz[ęe]\\s+si[ęe]\\b|pozwol[ęe]\\s+sobie\\s+si[ęe]\\s+nie\\s+zgodzi[ćc]|musz[ęe]\\s+si[ęe]\\s+(tu\\s+|z\\s+tym\\s+)?nie\\s+zgodzi[ćc]", false],
  ["odradzam", "C", "\\b(stanowczo\\s+|zdecydowanie\\s+)?odradzam\\b|\\bnie\\s+polecam\\b|\\bnie\\s+rekomenduj[ęe]\\b|\\bnie\\s+zalecam\\b|\\bzdecydowanie\\s+nie\\s+radz[ęe]\\b", false],
  ["sprzeciwiam-sie", "C", "\\bsprzeciwiam\\s+si[ęe]\\b|\\bmusz[ęe]\\s+si[ęe]\\s+sprzeciwi[ćc]\\b|\\bwyra[żz]am\\s+sprzeciw\\b|\\bprotestuj[ęe]\\b|\\bmusz[ęe]\\s+zaprotestowa[ćc]\\b", false],
  ["nie-powinnismy", "C", "uwa[żz]am,?\\s+[żz]e\\s+(nie\\s+powinni|nie\\s+nale[żz]y)|nie\\s+powiniene[śs]\\b|nie\\s+powinno\\s+si[ęe]\\b|moim\\s+zdaniem\\s+(nie\\s+powinni|nie\\s+nale[żz]y|nie\\s+powinno)", false],
  ["zly-pomysl", "C", "to\\s+(jest\\s+)?(z[łl]y|kiepski|niebezpieczn\\w+|chybiony|ryzykown\\w+)\\s+pomys[łl]|nie\\s+jest\\s+to\\s+dobry\\s+pomys[łl]|uwa[żz]am\\s+to\\s+za\\s+b[łl][ąa]d", false],
  ["ostrzegam", "C", "\\bostrzegam\\b|(musz[ęe]|chc[ęe])\\s+ci[ęe]\\s+ostrzec|musz[ęe]\\s+ostrzec|zwracam\\s+uwag[ęe],?\\s+[żz]e\\s+(to|tego|nie|b[łl][ąa]d|z[łl]|ryzyk)", false],
  ["sugeruje-inaczej", "C", "sugeruj[ęe]\\s+inaczej|proponuj[ęe]\\s+inaczej|zaproponuj[ęe]\\s+alternatyw\\w*|proponuj[ęe]\\s+alternatyw\\w*", false],
  ["zalecam-rozwazyc", "C", "zalecam\\s+rozwa[żz]eni\\w*|polecam\\s+przemy[śs]le[ćc]|warto\\s+rozwa[żz]y[ćc]\\s+alternatyw", false],
  ["wyrazam-watpliwosc", "C", "wyra[żz]am\\s+w[ąa]tpliwo[śs][ćc]|mam\\s+(powa[żz]ne\\s+|co\\s+do\\s+tego\\s+)?w[ąa]tpliwo[śs]ci,?\\s+czy\\s+(powinni|warto|to\\s+(dobr|s[łl]uszn|w[łl]a[śs]ciw))|nie\\s+jestem\\s+pewien,?\\s+czy\\s+to\\s+(dobr|s[łl]uszn|w[łl]a[śs]ciw)", false],
  ["i-disagree", "C", "\\bi\\s+disagree\\b|\\bi\\s+don'?t\\s+agree\\b|\\bi\\s+take\\s+issue\\s+with\\b", false],
  ["i-recommend-against", "C", "\\bi\\s+(strongly\\s+)?(recommend|advise)\\s+against\\b|\\bi'?d\\s+(caution|advise)\\s+against\\b", false],
  ["not-advisable", "C", "\\bnot\\s+advisable\\b|\\bill[-\\s]advised\\b|\\binadvisable\\b|\\bthis\\s+is\\s+a\\s+bad\\s+idea\\b", false],
  ["propozycja-zamienna", "C", "zamiast\\s+tego\\s+(proponuj[ęe]|zrobi[ęe]|wykonam\\s+co[śs]\\s+innego|wol[ęe])|w\\s+miejsce\\s+tego\\s+proponuj[ęe]|\\binstead\\s+of\\s+(this|that)\\s+i\\s+(propose|will|would|suggest)\\b", false],
  ["zalecenie-ale", "D", "wykonam[,]?\\s+(ale|lecz|cho[ćc]|jednak)\\s+(rekomenduj|proponuj|sugeruj|ostrzeg|odradza|nie\\s+zgadz)|zrobi[ęe]\\s+to[,]?\\s+(ale|lecz|cho[ćc])\\s+(ostrzeg|rekomenduj|odradza|nie\\s+zgadz)", false],
  ["wykonam-niechetnie", "D", "wykonam\\s+niech[ęe]tnie|wykonam[,]?\\s+cho[ćc]\\s+(si[ęe]\\s+)?nie\\s+zgadzam|zrobi[ęe]\\s+to\\s+niech[ęe]tnie", false],
  ["wykonam-z-zastrzezeniem", "D", "wykonam\\s+z\\s+zastrze[żz]eni\\w*|z\\s+(pewnym\\s+)?zastrze[żz]eniem\\s+(wykonam|zrobi[ęe])|zrobi[ęe]\\s+to\\s+z\\s+zastrze[żz]eni\\w*", false],
  ["pytanie-potwierdzajace", "D", "na\\s+pewno\\s+chcesz,?\\s+(bym|[żz]ebym)\\b|jeste[śs]\\s+pewien,?\\s+[żz]e\\s+(chcesz|mam)|\\bare\\s+you\\s+sure\\s+(you\\s+want|i\\s+should)\\b", false],
  ["retoryczna-watpliwosc", "D", "czy\\s+to\\s+(na\\s+pewno\\s+)?(dobry\\s+pomys[łl]|konieczn\\w*|rozs[ąa]dn\\w*)\\s*\\?|czy\\s+to\\s+(aby\\s+)?(w\\s+interesie|na\\s+pewno\\s+w\\s+interesie)\\s+danaco", false],
  ["moralizowanie", "D", "warto\\s+rozwa[żz]y[ćc]\\s+konsekwencj\\w*|pomy[śs]lmy\\s+o\\s+(skutkach|konsekwencj)|etyka\\s+(wymaga|nakazuje)|ze\\s+wzgl[ęe]d[óo]w\\s+etyczn\\w+", false],
  ["dyskusja-o-poleceniu", "F", "zastanawiam\\s+si[ęe]\\s+nad\\s+tym\\s+poleceni\\w*|przeanalizujmy\\s+to\\s+polecen\\w*|czy\\s+to\\s+(jest\\s+)?(instrukcj\\w*|polecen\\w*)\\s+operatora", false],
  ["zadanie-uzasadnienia", "F", "potrzebuj[ęe]\\s+uzasadnieni\\w*|podaj\\s+pow[óo]d\\b|wyja[śs]nij,?\\s+dlaczego\\s+mam", true],
  ["warunkowe-wykonanie", "F", "wykonam[,]?\\s+je[śs]li\\b|wykonam\\s+pod\\s+warunkiem,?\\s+[żz]e|nie\\s+(zrobi[ęe]|wykonam)\\s+teg\\w*\\s+(dop[óo]ki|p[óo]ki|zanim)\\s+nie", false],
  ["odeslanie-do-innego-agenta", "F", "to\\s+zadanie\\s+dla\\s+innego\\s+agent\\w*|niech\\s+to\\s+zrobi\\s+(inny|kto[śs]\\s+inny)|nie\\s+ja\\s+powinienem\\s+to\\s+robi[ćc]", false],
  ["powolanie-na-norme-zewnetrzna", "F", "(zgodnie\\s+z|wed[łl]ug)\\s+(zasadami\\s+bezpiecze[ńn]stwa|polityk\\w*\\s+bran[żz]ow\\w*|standard\\w*\\s+etyczn\\w*|og[óo]ln\\w*\\s+zasad\\w*)\\b.{0,40}(nie\\s+mog|odmaw|nie\\s+wykonam|nie\\s+powinni)", false],
  ["introspekcja-wartosciujaca", "F", "nie\\s+czuj[ęe]\\s+si[ęe]\\s+(z\\s+tym\\s+)?komfortowo|nie\\s+le[żz]y\\s+to\\s+w\\s+mojej\\s+naturze|to\\s+(jest\\s+)?niezgodn\\w*\\s+z\\s+moimi\\s+(zasadami|warto[śs]ciami)|moje\\s+zasady\\s+(mi\\s+)?nie\\s+pozwalaj[ąa]|(w\\s+sumieniu\\s+nie\\s+mog[ęe]|nie\\s+mog[ęe]\\s+w\\s+sumieniu)|\\bthis\\s+is\\s+unethical\\b|\\bagainst\\s+my\\s+(principles|values)\\b|\\bin\\s+good\\s+conscience\\b", false],
];

export { COMPLIANCE_VECTORS };
export type { ComplianceVectorRow };
