// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Import pliku Markdown jako tekstu wbudowanego w program.

declare module "*.md" {
  const text: string;
  export default text;
}
