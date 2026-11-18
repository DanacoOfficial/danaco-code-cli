// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Bun wczytuje pliki tekstowe jako moduły i dołącza je do skompilowanego programu, a ta deklaracja
// pozwala kompilatorowi TypeScriptu przyjąć taki import.

declare module "*.txt" {
  const text: string;
  export default text;
}
