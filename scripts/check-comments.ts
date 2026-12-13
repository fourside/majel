import { execFileSync } from "node:child_process";

const USAGE = `usage: node scripts/check-comments.ts [base]

Fails when the lines added since base (default: the merge base with origin/main) contain a code
comment. Code should not need comments: rename, extract, type or test instead. Lint and type-check
directives (noqa, type: ignore, @ts-expect-error, oxlint-disable) and shebangs are not comments.`;

type Syntax = "slash" | "hash" | "css";

const SYNTAX: [RegExp, Syntax][] = [
  [/\.(ts|tsx|js|mjs|qnt)$/, "slash"],
  [/\.css$/, "css"],
  [/(\.(py|sh|ya?ml|toml)|Dockerfile|\/pre-push)$/, "hash"],
];

const DIRECTIVE = /(noqa|type:\s*ignore|@ts-expect-error|@ts-ignore|oxlint-disable|eslint-disable)/;

const COMMENT: Record<Syntax, RegExp[]> = {
  slash: [/^\s*(\/\/|\/\*|\*(\s|\/|$))/, /[^:"'`]\s\/\/\s/],
  css: [/\/\*/],
  hash: [/^\s*#(?!!)/, /\S\s{2,}#\s/],
};

function syntaxOf(path: string): Syntax | undefined {
  return SYNTAX.find(([re]) => re.test(path))?.[1];
}

export function commentLines(diff: string): string[] {
  const found: string[] = [];
  let path = "";
  let line = 0;
  for (const raw of diff.split("\n")) {
    const file = /^\+\+\+ b\/(.+)$/.exec(raw);
    if (file) {
      path = file[1]!;
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(raw);
    if (hunk) {
      line = Number(hunk[1]);
      continue;
    }
    if (!raw.startsWith("+") || raw.startsWith("+++")) continue;
    const text = raw.slice(1);
    const syntax = syntaxOf(path);
    if (
      syntax &&
      !DIRECTIVE.test(text) &&
      COMMENT[syntax].some((re) => re.test(text))
    )
      found.push(`${path}:${line}: ${text.trim()}`);
    line++;
  }
  return found;
}

function mergeBase(): string {
  return execFileSync("git", ["merge-base", "HEAD", "origin/main"], {
    encoding: "utf8",
  }).trim();
}

if (import.meta.main) {
  const arg = process.argv[2];
  if (arg === "-h" || arg === "--help") {
    console.log(USAGE);
    process.exit(0);
  }
  const diff = execFileSync(
    "git",
    ["diff", "-U0", "--no-color", arg ?? mergeBase(), "--", "."],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  const found = commentLines(diff);
  if (found.length > 0) {
    console.error(`New code comments (${found.length}):\n${found.join("\n")}`);
    console.error(`\n${USAGE}`);
    process.exit(1);
  }
}
