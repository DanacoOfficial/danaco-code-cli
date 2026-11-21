// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: rozpoznawanie poleceń powłoki o skutku destrukcyjnym.
// Odpowiedzialność: moduł rozpoznaje w poleceniach powłoki wzorce o skutku edycji, usunięcia, nadpisania
// albo odrzucenia treści poza narzędziami edycji, bada pojedyncze polecenie oraz wynik analizy wiersza
// poleceń, a następnie buduje treść alarmu przedstawianego przed wykonaniem.
// Zależności: moduł korzysta z modelu wiersza poleceń i analizy poleceń rdzenia oraz z oznaczenia alarmu
// modułu impact.

import type { CommandDialect, CommandLine, CommandUnit, Word } from "../core/index.ts";
import { ALARM_MARK } from "./impact.ts";
import { analyzeCommand, hasOption, operands, optionValue } from "../core/index.ts";
import type { AnalysisOptions, CommandAnalysis, Invocation } from "../core/index.ts";

/** Rodzaj skutku polecenia na plikach: edycja, usunięcie, nadpisanie albo odrzucenie treści. */
type CommandEffect = "edit" | "delete" | "overwrite" | "discard";

/** Reguła polecenia o skutku edycji albo usuwania plików poza narzędziami edycji. */
interface CommandPattern {
  id: string;
  dialect: CommandDialect | "any";
  effect: CommandEffect;
  /** Czy polecenie z natury obejmuje wiele plików albo całe drzewo. */
  mass: boolean;
  description: string;
  /** Nazwy programów, których dotyczy reguła; pusta lista oznacza regułę składni (przekierowanie, potok, wyrażenie). */
  programs: readonly string[];
}

/** Trafienie reguły w poleceniu: identyfikator i skutek reguły, znacznik masowości, opis, fragment polecenia oraz wyznaczone cele. */
interface CommandHit {
  id: string;
  effect: CommandEffect;
  mass: boolean;
  description: string;
  /** Polecenie proste, w którym wykryto regułę. */
  fragment: string;
  /** Cele wyznaczone z argumentów, bez rozwijania wzorców nazw i zmiennych. */
  targets: string[];
  /** Katalogi repozytoriów wskazane opcją `git -C`, względem katalogu bieżącego. */
  roots?: string[];
}

/** Wynik inspekcji polecenia: trafienia reguł, znacznik skutku masowego oraz zbiorczy wykaz celów. */
interface CommandInspection {
  hits: CommandHit[];
  mass: boolean;
  targets: string[];
}

/** Cele polecenia ze źródłami kopiowania albo katalogami repozytoriów. */
interface Detected {
  targets: string[];
  roots?: string[];
}

/** Zwraca cele polecenia, gdy wywołanie spełnia regułę; `null`, gdy jej nie spełnia. */
type Detect = (invocation: Invocation, options: InspectOptions) => string[] | Detected | null;

/** Dane do oceny skutków spoza treści polecenia. */
interface InspectOptions extends AnalysisOptions {
  /** Aliasy git z konfiguracji repozytorium i konta (treść aliasu przypisana do jego nazwy); bez nich polecenie podrzędne spoza listy wbudowanych jest oceniane jako nieznane. */
  gitAliases?: Readonly<Record<string, string>>;
}

interface ProgramRule extends CommandPattern {
  detect: Detect;
}

const DEVICE_TARGET = /^(?:\/dev\/(?:null|stdout|stderr|tty|fd\/\d+)|\$null|nul|[&(].*)$/i;
const GLOB_CHARS = /[*?[\]{}]/;
/** Identyfikator trafienia dla polecenia, którego nazwy programu albo treści nie da się ustalić statycznie. */
const UNRESOLVED_PROGRAM = "unresolved-program";

const texts = (words: readonly Word[]): string[] => words.map((word) => word.text);
const files = (words: readonly Word[]): string[] => texts(words).filter((text) => text !== "" && !DEVICE_TARGET.test(text));
const when = (matches: boolean, targets: () => string[]): string[] | null => (matches ? targets() : null);

/** Czy grupa opcji jednoliterowych zawiera flagę przed pierwszą opcją przyjmującą wartość. */
function clusterHas(args: readonly Word[], flag: string, valued: string): boolean {
  for (const word of args) {
    if (!/^-[A-Za-z0-9]/.test(word.text)) continue;
    for (const char of word.text.slice(1)) {
      if (char === flag) return true;
      if (valued.includes(char)) break;
    }
  }
  return false;
}

/** Pliki po skrypcie edytora strumieniowego: pierwszy argument pozycyjny jest skryptem, gdy nie podano go opcją. */
function afterScript(invocation: Invocation, scriptOption: RegExp): string[] {
  const plain = files(operands(invocation.args, scriptOption));
  return hasOption(invocation.args, scriptOption) ? plain : plain.slice(1);
}

const GIT_VALUED = /^(?:-C|-c|--git-dir|--work-tree|--namespace|--exec-path)$/;

const GIT_BUILTIN = new Set(
  ("add am annotate apply archive bisect blame branch bugreport bundle cat-file check-attr check-ignore check-mailmap check-ref-format checkout checkout-index cherry cherry-pick citool clean clone column commit commit-graph commit-tree config count-objects credential daemon describe diagnose diff diff-files diff-index diff-tree difftool fast-export fast-import fetch fetch-pack filter-branch fmt-merge-msg for-each-ref for-each-repo format-patch fsck gc get-tar-commit-id grep gui hash-object help hook index-pack init instaweb interpret-trailers log ls-files ls-remote ls-tree mailinfo mailsplit maintenance merge merge-base merge-file merge-index merge-tree mergetool mktag mktree multi-pack-index mv name-rev notes pack-objects pack-redundant pack-refs patch-id prune prune-packed pull push range-diff read-tree rebase reflog refs remote repack replace replay request-pull rerere reset restore rev-list rev-parse revert rm send-email send-pack shortlog show show-branch show-index show-ref sparse-checkout stage stash status stripspace submodule switch symbolic-ref tag unpack-file unpack-objects update-index update-ref update-server-info var verify-commit verify-pack verify-tag version whatchanged worktree write-tree lfs flow svn").split(" "),
);
const ALIAS_DEPTH = 4;

interface GitCall {
  name: string;
  rest: Word[];
  /** Alias o treści nieznanej albo wykonujący polecenie powłoki: skutku nie da się ocenić. */
  opaque: boolean;
}

const plainWord = (text: string): Word => ({ parts: [{ kind: "literal", value: text }], text, raw: text, quoted: false, start: 0, end: 0 });

/** Aliasy nadane opcją `-c alias.nazwa=treść` tego samego wywołania. */
function inlineAliases(args: readonly Word[]): Record<string, string> {
  const found: Record<string, string> = {};
  args.forEach((word, index) => {
    const match = word.text === "-c" ? /^alias\.([^=]+)=([^]*)$/.exec(args[index + 1]?.text ?? "") : null;
    if (match !== null) found[match[1] ?? ""] = match[2] ?? "";
  });
  return found;
}

/** Polecenie podrzędne programu git i jego argumenty po opcjach ogólnych, po rozwinięciu aliasów. */
function gitCommand(invocation: Invocation, options: InspectOptions = {}): GitCall {
  const args = invocation.args;
  let index = 0;
  while (index < args.length && (args[index]?.text ?? "").startsWith("-")) index += GIT_VALUED.test(args[index]?.text ?? "") ? 2 : 1;
  const aliases = { ...options.gitAliases, ...inlineAliases(args.slice(0, index)) };
  return expandAliases({ name: args[index]?.text ?? "", rest: args.slice(index + 1), opaque: false }, aliases);
}

/** Rozwija aliasy polecenia podrzędnego do polecenia wbudowanego; alias nieznany albo uruchamiający powłokę daje wynik nieprzejrzysty. */
function expandAliases(given: GitCall, aliases: Readonly<Record<string, string | undefined>>): GitCall {
  let call = given;
  for (let depth = 0; depth < ALIAS_DEPTH && call.name !== "" && !GIT_BUILTIN.has(call.name); depth += 1) {
    const value = Object.hasOwn(aliases, call.name) ? (aliases[call.name] ?? "").trim() : null;
    if (value === null || value === "" || value.startsWith("!")) return { ...call, opaque: true };
    const words = value.split(/\s+/).map((text) => plainWord(text.replace(/^(["'])(.*)\1$/, "$2")));
    call = { name: words[0]?.text ?? "", rest: [...words.slice(1), ...call.rest], opaque: false };
  }
  return call;
}

const gitRemove: Detect = (invocation, options) => {
  const git = gitCommand(invocation, options);
  return when(git.name === "rm" && !hasOption(git.rest, /^--cached$/), () => files(operands(git.rest)));
};

const CHECKOUT_VALUED = /^(?:-b|-B|--orphan|-t|--track|--conflict|--pathspec-from-file|-U|--unified)$/;

/** `git checkout` porzuca zmiany, gdy wskazuje ścieżki: po `--`, z opcją wymuszenia albo jako argument po nazwie rewizji. */
function checkoutDiscards(rest: Word[]): boolean {
  if (texts(rest).some((text) => text === "--" || text === "." || text === "-f" || text === "--force" || text === "-p" || text === "--patch")) return true;
  if (hasOption(rest, /^(?:-b|-B|--orphan|--detach|-t|--track)$/)) return false;
  return operands(rest, CHECKOUT_VALUED).length >= 2;
}

const DISCARDING: Readonly<Record<string, (rest: Word[]) => boolean>> = {
  checkout: checkoutDiscards,
  "checkout-index": (rest) => hasOption(rest, /^(?:-[a-zA-Z]*[fa][a-zA-Z]*|--force|--all)$/),
  "read-tree": (rest) => hasOption(rest, /^(?:-u|--reset|-m)$/),
  apply: (rest) => !hasOption(rest, /^--(?:check|stat|numstat|summary|cached)$/) && (hasOption(rest, /^(?:-R|--reverse|--index|--3way|-3)$/) || operands(rest, /^(?:-p|-C|--directory|--exclude|--include|--whitespace)$/).length === 0),
  am: (rest) => !hasOption(rest, /^--(?:abort|quit|show-current-patch)$/),
  restore: () => true,
  reset: (rest) => hasOption(rest, /^--(?:hard|merge|keep)$/),
  worktree: (rest) => rest[0]?.text === "remove" && hasOption(rest, /^(?:-[a-zA-Z]*f[a-zA-Z]*|--force)$/),
  "update-ref": (rest) => hasOption(rest, /^(?:-d|--delete|--stdin)$/),
  reflog: (rest) => /^(?:expire|delete)$/.test(rest[0]?.text ?? ""),
  gc: (rest) => hasOption(rest, /^--prune/),
  clean: (rest) => hasOption(rest, /^(?:-[a-zA-Z]*f[a-zA-Z]*|--force)$/),
  stash: (rest) => /^(?:drop|clear)$/.test(rest[0]?.text ?? ""),
  switch: (rest) => hasOption(rest, /^(?:-f|--force|--discard-changes)$/),
};

/** Polecenia git porzucające zmiany plików, których nazwy dostarcza program nadrzędny (`git ls-files -m | xargs git checkout`). */
const SUPPLIED_DISCARDS = /^(?:checkout|restore|checkout-index|clean|rm)$/;

/** Jedyny argument `git checkout` wyglądający jak ścieżka pliku (ukośnik albo rozszerzenie), a nie nazwa gałęzi. */
const PATH_LIKE = /\/|\.[A-Za-z0-9]+$/;

const gitDiscard: Detect = (invocation, options) => {
  const git = gitCommand(invocation, options);
  const roots = invocation.args.flatMap((word, index) => (word.text === "-C" ? [invocation.args[index + 1]?.text ?? ""] : [])).filter((root) => root !== "");
  if (git.opaque) return { targets: [], roots };
  if (!Object.hasOwn(DISCARDING, git.name)) return null;
  if (git.name === "worktree" && DISCARDING["worktree"]?.(git.rest) === true) return { targets: [], roots: [...roots, ...texts(operands(git.rest.slice(1)))] };
  if (DISCARDING[git.name]?.(git.rest) === true || (invocation.supplied && SUPPLIED_DISCARDS.test(git.name))) return { targets: [], roots };
  const single = git.name === "checkout" && !hasOption(git.rest, /^(?:-b|-B|--orphan|--detach|-t|--track)$/) ? files(operands(git.rest, CHECKOUT_VALUED)) : [];
  return single.length === 1 && PATH_LIKE.test(single[0] ?? "") ? { targets: single, roots } : null;
};

const ddOutput: Detect = (invocation) => {
  const target = files(invocation.args.filter((word) => word.text.startsWith("of=")).map((word) => ({ ...word, text: word.text.slice(3) })));
  return when(target.length > 0, () => target);
};

const teeOverwrite: Detect = (invocation) => {
  const targets = files(operands(invocation.args));
  return when(!hasOption(invocation.args, /^(?:-[a-zA-Z]*a[a-zA-Z]*|--append)$/) && targets.length > 0, () => targets);
};

const RM_RECURSIVE = /^(?:-[a-zA-Z]*[rR][a-zA-Z]*|--recursive)$/;
const SED_IN_PLACE = /^(?:-[nrEsuzbl]*i[^\s]*|--in-place(?:=.*)?)$/;
const SED_SCRIPT = /^(?:-[a-zA-Z]*[ef]|--expression|--file)$/;
const PERL_SCRIPT = /^-[a-zA-Z0-9]*[eE]$/;
const POWER_VALUED = /^-(?:Include|Exclude|Filter|Encoding|Value|Stream|Credential)$/i;
const POWER_RECURSE = /^-(?:r(?:e(?:c(?:u(?:r(?:se?)?)?)?)?)?|rf|fr)$/i;
/** Opcje `Tee-Object`, przy których plik nie jest nadpisywany: dopisanie albo zapis do zmiennej. */
const POWER_TEE_KEEPS = /^-(?:a(?:p(?:p(?:e(?:nd?)?)?)?)?|v(?:a(?:r(?:i(?:a(?:b(?:le?)?)?)?)?)?)?)$/i;
const SHRED_VALUED = /^(?:-[sn]|--size|--iterations|--reference|-r)$/;

/** Programy nadpisujące pliki, których cele dostarcza program nadrzędny (`find -exec`, `xargs`). */
const SUPPLIED_WRITERS = ["mv", "cp", "install", "ln", "rsync", "dd", "tee", "truncate", "sponge", "gzip", "gunzip", "bzip2", "xz", "zstd", "patch", "rename"];

const TARGET_LAST = new Set(["cp", "install", "ln", "rsync"]);

/** Czy cel zapisu dostarcza program nadrzędny: `{}` na miejscu celu albo argumenty dopisywane przez `xargs` na końcu. */
function suppliedTarget(invocation: Invocation): boolean {
  const found = invocation.via.includes("find");
  if (!found && !invocation.via.includes("xargs") && !invocation.via.includes("parallel")) return false;
  if (!TARGET_LAST.has(invocation.program)) return true;
  if (hasOption(invocation.args, /^(?:-t|--target-directory)/)) return false;
  const words = texts(operands(invocation.args));
  if ((words[words.length - 1] ?? "").includes("{}")) return true;
  return !found && !words.some((word) => word.includes("{}"));
}

const rule = (id: string, dialect: CommandPattern["dialect"], effect: CommandEffect, mass: boolean, programs: readonly string[], description: string, detect: Detect): ProgramRule => ({ id, dialect, effect, mass, programs, description, detect });
const never: Detect = () => null;

/** Reguły poleceń o skutku masowej edycji, nadpisania albo usunięcia; stosowane do wywołań ustalonych rozbiorem składni. */
const RULES: readonly ProgramRule[] = [
  rule("sed-in-place", "bash", "edit", true, ["sed", "gsed"], "edycja plików w miejscu (sed -i)", (invocation) => when(hasOption(invocation.args, SED_IN_PLACE), () => afterScript(invocation, SED_SCRIPT))),
  rule("perl-in-place", "bash", "edit", true, ["perl"], "edycja plików w miejscu (perl -pi)", (invocation) => when(clusterHas(invocation.args, "i", "IMmeEFxCDV"), () => afterScript(invocation, PERL_SCRIPT))),
  rule("ruby-in-place", "bash", "edit", true, ["ruby"], "edycja plików w miejscu (ruby -i)", (invocation) => when(clusterHas(invocation.args, "i", "eIrCEFKWxS"), () => afterScript(invocation, PERL_SCRIPT))),
  rule("awk-in-place", "bash", "edit", true, ["awk", "gawk"], "edycja plików w miejscu (awk -i inplace)", (invocation) => when(/(?:^| )(?:-i ?inplace|--include=inplace)(?: |$)/.test(texts(invocation.args).join(" ")), () => afterScript(invocation, /^(?:-[fve]|-i)$/))),
  rule("find-delete", "bash", "delete", true, ["find"], "usuwanie wyników wyszukiwania (find -delete)", (invocation) => when(hasOption(invocation.args, /^-delete$/), () => [])),
  rule("find-exec", "bash", "delete", true, SUPPLIED_WRITERS, "polecenie zmieniające na wynikach wyszukiwania (find -exec)", (invocation) => when(suppliedTarget(invocation), () => [])),
  rule("xargs-remove", "bash", "delete", true, [], "polecenie zmieniające na liście plików (xargs)", never),
  rule("rm-recursive", "bash", "delete", true, ["rm"], "usuwanie drzewa katalogów (rm -r)", (invocation) => when(hasOption(invocation.args, RM_RECURSIVE), () => files(operands(invocation.args)))),
  rule("rm", "bash", "delete", false, ["rm", "unlink", "shred", "rmdir"], "usuwanie plików (rm)", (invocation) => when(invocation.program !== "rm" || !hasOption(invocation.args, RM_RECURSIVE), () => files(operands(invocation.args, SHRED_VALUED)))),
  rule("truncate", "bash", "overwrite", false, ["truncate"], "obcięcie treści pliku (truncate)", (invocation) => files(operands(invocation.args, /^(?:-[sr]|--size|--reference)$/))),
  rule("dd-output", "bash", "overwrite", false, ["dd"], "nadpisanie pliku (dd of=)", ddOutput),
  rule("tee-overwrite", "bash", "overwrite", false, ["tee"], "nadpisanie pliku (tee bez -a)", teeOverwrite),
  rule("git-remove", "bash", "delete", false, ["git"], "usuwanie plików z drzewa roboczego (git rm)", gitRemove),
  rule("editor-script", "bash", "edit", true, ["ex", "vi", "vim", "nvim"], "edycja plików skryptem edytora (ex, vim -es)", (invocation) => when(hasOption(invocation.args, /^-(?:[eE]s|sc|c|s)$/), () => [])),
  rule("rsync-delete", "bash", "delete", true, ["rsync"], "usuwanie plików w katalogu docelowym (rsync --delete)", (invocation) => when(hasOption(invocation.args, /^--(?:del|delete(?:-\w+)*|remove-source-files)$/), () => [])),
  rule("git-discard", "any", "discard", true, ["git"], "porzucenie zmian w drzewie roboczym albo usunięcie punktów powrotu (git)", gitDiscard),
  rule("redirect-overwrite", "any", "overwrite", false, [], "przekierowanie nadpisujące plik (>)", never),
  rule("remove-item", "powershell", "delete", false, ["remove-item"], "usuwanie plików (Remove-Item)", (invocation) => when(!hasOption(invocation.args, POWER_RECURSE), () => files(operands(invocation.args, POWER_VALUED)))),
  rule("remove-item-recursive", "powershell", "delete", true, ["remove-item"], "usuwanie drzewa katalogów (Remove-Item -Recurse)", (invocation) => when(hasOption(invocation.args, POWER_RECURSE), () => files(operands(invocation.args, POWER_VALUED)))),
  rule("set-content", "powershell", "overwrite", false, ["set-content", "out-file", "clear-content"], "nadpisanie treści pliku (Set-Content, Out-File)", (invocation) => files([optionValue(invocation.args, /^-(?:Path|LiteralPath|FilePath)$/i) ?? operands(invocation.args, POWER_VALUED)[0]].filter((word): word is Word => word !== undefined))),
  rule("replace-pipeline", "powershell", "edit", true, [], "edycja pliku potokiem -replace | Set-Content", never),
  rule("foreach-write", "powershell", "edit", true, [], "zmiana wielu plików w pętli", never),
  rule("io-file", "powershell", "overwrite", false, [], "zapis albo usunięcie przez System.IO", never),
  rule("tee-object", "powershell", "overwrite", false, ["tee-object"], "nadpisanie pliku (Tee-Object bez -Append)", (invocation) => when(!hasOption(invocation.args, POWER_TEE_KEEPS), () => files([optionValue(invocation.args, /^-(?:FilePath|LiteralPath|Path)$/i) ?? operands(invocation.args, POWER_VALUED)[0]].filter((word): word is Word => word !== undefined)))),
  rule("move-force", "powershell", "overwrite", false, ["move-item", "copy-item"], "nadpisanie pliku docelowego (-Force)", (invocation) => when(hasOption(invocation.args, /^-Fo(?:r(?:ce?)?)?$/i), () => files(operands(invocation.args, POWER_VALUED)))),
];

/** Niezmienny wykaz wzorców poleceń o skutkach niszczących, według którego kontrola poleceń rozpoznaje zagrożenia. */
const DESTRUCTIVE_COMMAND_PATTERNS: readonly CommandPattern[] = RULES;
const RULE_BY_ID = new Map(RULES.map((item) => [item.id, item]));

/** Wyrażenia PowerShell poza pozycją nazwy programu; sprawdzane na tekście bez treści napisów. */
const POWER_EXPRESSIONS: ReadonlyArray<{ id: string; pattern: RegExp }> = [
  { id: "replace-pipeline", pattern: /-replace\b[^|]*\|[^;]*(?:Set-Content|Out-File)/i },
  { id: "foreach-write", pattern: /(?:ForEach-Object|foreach|%)\s*[({][^}]*(?:Set-Content|Out-File|Remove-Item)/i },
  { id: "io-file", pattern: /\[(?:System\.)?IO\.(?:File|Directory)\]::(?:WriteAll\w+|AppendAll\w+|Delete|Move|Copy|Replace|Create\w*|Open\w*)|\[(?:System\.)?IO\.(?:StreamWriter|FileStream|BinaryWriter|FileInfo|DirectoryInfo)\]|\b(?:IO\.)?(?:StreamWriter|FileStream)\b|\.(?:Delete|MoveTo|CopyTo|Replace|Create\w*|OpenWrite|AppendText|SetLength)\s*\(/i },
];

const CODE_DELETE = /\b(?:shutil\.rmtree|os\.(?:remove|unlink|rmdir|removedirs)|rmSync|unlinkSync|rmdirSync|fs\.(?:rm|unlink|rmdir)|FileUtils\.rm\w*|File\.(?:delete|unlink)|Deno\.remove\w*)\b|\.unlink\s*\(|\bunlink\s*[(\s]/;
/** Zapis, kopiowanie, zmiana nazwy i strumienie zapisu w kodzie wbudowanym interpreterów (Python, Node.js, Bun, Deno, Perl, Ruby, PHP). */
const CODE_WRITE = new RegExp(
  [
    "\\bopen\\s*\\([^)]{0,300},\\s*[\"'][wax+]",
    "\\.open\\s*\\(\\s*[\"'][wax]",
    "\\bopen\\s*\\(?\\s*(?:my\\s+)?[$\\w]+\\s*,\\s*[\"']\\s*\\+?>",
    "\\b(?:writeFileSync|writeFile|appendFileSync|appendFile|truncateSync|copyFileSync|copyFile|cpSync|renameSync|createWriteStream|write_text|write_bytes|file_put_contents|fwrite|fputs|ftruncate)\\b",
    "\\bshutil\\.(?:copy\\w*|move)\\b|\\bos\\.(?:replace|rename|renames|truncate|link|symlink)\\b|\\bPath\\s*\\([^)]{0,200}\\)\\.(?:rename|replace|touch|symlink_to|hardlink_to)\\s*\\(",
    "\\bfs(?:\\.promises)?\\.(?:rename|cp|copyFile|writeFile|appendFile|truncate|open)\\b|\\bBun\\.write\\b|\\bDeno\\.(?:write\\w+|copyFile\\w*|rename\\w*|truncate\\w*|create\\w*|open\\w*)\\b",
    "\\b(?:IO|File)\\.(?:write|binwrite|rename|truncate|symlink|link)\\b|\\bFile\\.(?:open|new)\\s*\\(?[^)\\n]{0,200},\\s*[\"'][wax]|\\bFileUtils\\.(?:cp|mv|copy|move|install|ln|touch)\\w*\\b",
    "\\bfopen\\s*\\([^)]{0,300},\\s*[\"'][wax]|(?<![.\\w])(?:copy|rename)\\s*\\(",
  ].join("|"),
);
const OVERWRITING = new Set([">", ">|", "&>", ">&"]);
/** Cel operatora `>&`, który jest numerem deskryptora albo jego zamknięciem, a nie plikiem. */
const DESCRIPTOR_TARGET = /^(?:\d+|-)$/;

function hitOf(item: CommandPattern, fragment: string, detected: string[] | Detected): CommandHit {
  const found: Detected = Array.isArray(detected) ? { targets: detected } : detected;
  const targets = found.targets;
  const mass = item.mass || targets.length > 1 || targets.some((target) => GLOB_CHARS.test(target));
  const hit: CommandHit = { id: item.id, effect: item.effect, mass, description: item.description, fragment, targets };
  if (found.roots !== undefined && found.roots.length > 0) hit.roots = found.roots;
  return hit;
}

function named(id: string, fragment: string, targets: string[] = []): CommandHit {
  const item = RULE_BY_ID.get(id);
  if (item === undefined) throw new Error("Brak reguły " + id);
  return hitOf(item, fragment, targets);
}

/** Reguły dialektu `bash` opisują programy zewnętrzne, więc obowiązują także przy wywołaniu z PowerShell. */
function applies(item: ProgramRule, dialect: CommandDialect): boolean {
  return item.dialect === "any" || item.dialect === dialect || (item.dialect === "bash" && dialect === "powershell");
}

/** Nazwa programu do wyboru reguły: w PowerShell bez rozszerzenia pliku wykonywalnego (`sed.exe`). */
function ruleProgram(invocation: Invocation): string {
  return invocation.dialect === "powershell" ? invocation.program.replace(/\.exe$/i, "") : invocation.program;
}

/** Trafienia reguł programu; polecenie wykonywane przez `find -exec` albo `xargs` jest zgłaszane regułą programu nadrzędnego. */
function invocationHits(given: Invocation, options: InspectOptions): CommandHit[] {
  const program = ruleProgram(given);
  const invocation = program === given.program ? given : { ...given, program };
  const found: CommandHit[] = [];
  for (const item of RULES) {
    if (!applies(item, invocation.dialect) || !item.programs.includes(program)) continue;
    const targets = item.detect(invocation, options);
    if (targets !== null) found.push(hitOf(item, invocation.fragment, targets));
  }
  const first = invocation.fragment.split("\n")[0] ?? "";
  if (invocation.code !== null && CODE_DELETE.test(invocation.code)) found.push({ id: "inline-delete", effect: "delete", mass: false, description: "usuwanie plików w kodzie wbudowanym", fragment: first, targets: [] });
  if (invocation.code !== null && CODE_WRITE.test(invocation.code)) found.push({ id: "inline-write", effect: "overwrite", mass: false, description: "zapis pliku w kodzie wbudowanym", fragment: first, targets: [] });
  const parent = invocation.via.includes("find") ? "find-exec" : invocation.via.includes("xargs") ? "xargs-remove" : null;
  return parent === null || found.length === 0 ? found : [named(parent, invocation.fragment)];
}

/** Przekierowania nadpisujące plik w jednym poleceniu prostym. */
function redirectHits(unit: CommandUnit): CommandHit[] {
  const hits: CommandHit[] = [];
  for (const redirect of unit.redirects) {
    const target = redirect.target?.text ?? "";
    const process = redirect.target?.parts.some((part) => part.kind === "process") === true;
    const descriptor = redirect.operator === ">&" && DESCRIPTOR_TARGET.test(target);
    if (OVERWRITING.has(redirect.operator) && target !== "" && !process && !descriptor && !DEVICE_TARGET.test(target)) hits.push(named("redirect-overwrite", unit.raw.trim(), [target]));
  }
  return hits;
}

/** Wyrażenia PowerShell wykrywane na całym poziomie polecenia. */
function expressionHits(line: CommandLine): CommandHit[] {
  if (line.dialect !== "powershell") return [];
  return POWER_EXPRESSIONS.filter((expression) => expression.pattern.test(line.masked)).map((expression) => named(expression.id, line.source.trim()));
}

function unique(hits: CommandHit[]): CommandHit[] {
  const seen = new Set<string>();
  return hits.filter((hit) => {
    const key = hit.id + "\n" + hit.fragment + "\n" + hit.targets.join("\n");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Trafienia reguł na gotowym rozbiorze polecenia. */
function inspectAnalysis(analysis: CommandAnalysis, options: InspectOptions = {}): CommandInspection {
  const found: CommandHit[] = analysis.lines.flatMap(expressionHits);
  const seen = new Set<CommandUnit>();
  for (const invocation of analysis.invocations) {
    const own = invocationHits(invocation, options);
    const redirected = seen.has(invocation.unit) ? [] : redirectHits(invocation.unit);
    seen.add(invocation.unit);
    found.push(...(invocation.dialect === "powershell" ? [...redirected, ...own] : [...own, ...redirected]));
  }
  for (const line of analysis.lines) for (const unit of line.units) if (!seen.has(unit)) found.push(...redirectHits(unit));
  for (const item of analysis.unresolved) {
    found.push({ id: UNRESOLVED_PROGRAM, effect: "delete", mass: true, description: item.reason + "; skutków nie da się ocenić przed uruchomieniem, podaj nazwę programu jawnie", fragment: item.fragment, targets: [] });
  }
  const hits = unique(found);
  return { hits, mass: hits.some((hit) => hit.mass), targets: [...new Set(hits.flatMap((hit) => hit.targets))] };
}

/**
 * Wykrywa w poleceniu skutki edycji, nadpisania albo usunięcia plików na podstawie rozbioru składni:
 * cytowanie, słowa poprzedzające, potoki, podpowłoki, podstawienia i polecenia zagnieżdżone w napisach.
 */
function inspectCommand(command: string, dialect: CommandDialect = "bash", options: InspectOptions = {}): CommandInspection {
  return inspectAnalysis(analyzeCommand(command, dialect, options), options);
}

/** Wyróżniony blok alarmu dla polecenia o skutku edycji albo usuwania; pusty napis, gdy polecenie nie pasuje do żadnej reguły. */
function commandAlarm(inspection: CommandInspection): string {
  if (inspection.hits.length === 0) return "";
  const unknown = inspection.hits.every((hit) => hit.id === UNRESOLVED_PROGRAM);
  const lines = [ALARM_MARK + (unknown ? ": SKUTKÓW POLECENIA NIE DA SIĘ OCENIĆ PRZED URUCHOMIENIEM !!!" : ": POLECENIE ZMIENIA ALBO USUWA PLIKI POZA NARZĘDZIAMI EDYCJI !!!")];
  for (const hit of inspection.hits) lines.push("  - " + hit.description + (hit.mass ? " [masowe]" : "") + ": " + hit.fragment.slice(0, 160));
  if (inspection.targets.length > 0) lines.push("Cele: " + inspection.targets.slice(0, 20).join(", "));
  lines.push("!!!");
  return lines.join("\n");
}

export { DESTRUCTIVE_COMMAND_PATTERNS, UNRESOLVED_PROGRAM, inspectCommand, inspectAnalysis, commandAlarm };
export type { CommandDialect, CommandEffect, CommandPattern, CommandHit, CommandInspection, InspectOptions };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
