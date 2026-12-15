# Danaco Code CLI: Przegląd architektury

Schemat pokazuje główne części produktu i kierunek żądań. Pomija hosty, adresy i szczegóły realizacji. Opis części zawiera [wersja angielska](architecture.md).

```mermaid
flowchart LR
    U([Użytkownik])
    C0["CLI"]
    C1["SDK"]
    C2["Narzędzia"]
    U --> C0
    C0 --> C1
    C0 --> C2
```

Części produktu:

- CLI
- SDK
- Narzędzia
