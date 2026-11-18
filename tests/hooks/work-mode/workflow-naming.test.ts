// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { danacoMessages } from "../../../src/hooks/danaco/messages-source.ts";
import { WorkflowNaming } from "../../../src/hooks/danaco/work-mode/workflow-naming.ts";

const root = mkdtempSync(join(tmpdir(), "wm-naming-"));
const dictionary = join(root, "members.tsv");
writeFileSync(dictionary, "# comment\r\nplan\tpl\r\nzlecenie\r\n\r\n  wynik  \tx\nkod\n#hidden\ntesty\nlista\nnazwa\nopis\nskrypt\ndane\npraca\nsa\n");
const deps = { messages: danacoMessages(), modernize: (text: string) => text };
const many = Array(2).fill("plan wynik kod testy lista nazwa opis skrypt dane praca").join(" ");
const manyAccent = Array(2).fill("plan wynik kod testy lista nazwa opis skrypt dane praca ą").join(" ");

afterAll(() => rmSync(root, { recursive: true, force: true }));

test("the dictionary of Polish members skips comments and blank lines and keeps the first column", () => {
  expect([...new WorkflowNaming(deps, dictionary).polishMembers()].sort()).toEqual(["dane", "kod", "lista", "nazwa", "opis", "plan", "praca", "sa", "skrypt", "testy", "wynik", "zlecenie"]);
});

test("a workflow with a valid kebab-case name and English text is accepted", () => {
  const naming = new WorkflowNaming(deps, dictionary);
  expect(naming.check("Workflow", { script: "export const meta = {name: 'review-changes'}\nconst x = 1" })).toBeNull();
  expect(naming.check("Workflow", { script: "meta = {name: `ok-name`}" })).toBe(null);
});

test("a workflow name containing Polish members is denied with the member list", () => {
  expect(new WorkflowNaming(deps, dictionary).check("Workflow", { script: 'meta = { name : "plan-wynik" }' })).toEqual(["deny", "[DANACO_MODE_NOTICE] Danaco Agent 5.0: Workflow call rejected - workflow name `plan-wynik` not an English kebab-case name or contains Polish members (plan, wynik). Workflow named in English in kebab-case per naming standard and run again.\nWywołanie Workflow odrzucone - nazwa przepływu `plan-wynik` nie jest angielską nazwą w kebab-case lub zawiera polskie człony (plan, wynik). Przepływ nazywany po angielsku w kebab-case wg standardu nazewnictwa i uruchamiany ponownie."]);
});

test("a workflow without a name or with a malformed name is denied", () => {
  const naming = new WorkflowNaming(deps, dictionary);
  expect(naming.check("Workflow", { script: "export const meta = { description: 'x' }" })).toEqual(["deny", "[DANACO_MODE_NOTICE] Danaco Agent 5.0: Workflow call rejected - workflow name `` not an English kebab-case name or contains Polish members (-). Workflow named in English in kebab-case per naming standard and run again.\nWywołanie Workflow odrzucone - nazwa przepływu `` nie jest angielską nazwą w kebab-case lub zawiera polskie człony (-). Przepływ nazywany po angielsku w kebab-case wg standardu nazewnictwa i uruchamiany ponownie."]);
  expect(naming.check("Workflow", { script: "meta = {name: 'Review_Changes'}" })?.[0]).toBe("deny");
});

test("a script with many Polish words and no Polish letters is denied", () => {
  expect(new WorkflowNaming(deps, dictionary).check("Workflow", { script: "meta = {name: 'review-changes'} " + many })).toEqual(["deny", "[DANACO_MODE_NOTICE] Danaco Agent 5.0: Workflow call rejected - its script contains Polish text (20 Polish words) without Polish diacritical marks. Polish text written with full diacritical marks; workflow run again.\nWywołanie Workflow odrzucone - jego skrypt zawiera polski tekst (20 polskich wyrazów) bez polskich znaków diakrytycznych. Polski tekst zapisywany z pełnymi znakami diakrytycznymi; przepływ uruchamiany ponownie."]);
});

test("a script with Polish words and a Polish letter or too few words is accepted", () => {
  const naming = new WorkflowNaming(deps, dictionary);
  expect(naming.check("Workflow", { script: "meta = {name: 'review-changes'} " + manyAccent })).toBeNull();
  expect(naming.check("Workflow", { script: "meta = {name: 'review-changes'} plan wynik kod testy lista nazwa opis" })).toBeNull();
});

test("other tools and inputs without a string script are ignored", () => {
  const naming = new WorkflowNaming(deps, dictionary);
  expect(naming.check("Bash", { script: "meta = {name: 'plan-wynik'}" })).toBeNull();
  expect(naming.check("Workflow", { script: 12 })).toBeNull();
  expect(naming.check("Workflow", { nope: 1 })).toBeNull();
  expect(naming.check("Workflow", [])).toBeNull();
  expect(naming.check("Workflow", null)).toBeNull();
});

test("a missing dictionary yields an empty member set so only kebab-case names are checked", () => {
  const naming = new WorkflowNaming(deps, join(root, "missing.tsv"));
  expect([...naming.polishMembers()]).toEqual([]);
  expect(naming.check("Workflow", { script: "meta = {name: 'plan-wynik'}" })).toBeNull();
});
