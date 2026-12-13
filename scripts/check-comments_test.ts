import { test } from "node:test";
import assert from "node:assert/strict";
import { commentLines } from "./check-comments.ts";

const SLASHES = "/".repeat(2);
const HASH = "#";

function diff(path: string, ...added: string[]): string {
  return [
    `diff --git a/${path} b/${path}`,
    `+++ b/${path}`,
    `@@ -0,0 +1,${added.length} @@`,
    ...added.map((l) => `+${l}`),
  ].join("\n");
}

test("check-comments > finds added line, block, doc and trailing comments in TypeScript", () => {
  const found = commentLines(
    diff(
      "app/src/a.ts",
      `${SLASHES} why`,
      "/** doc */",
      " * more",
      `const a = 1; ${SLASHES} note`,
      "const ok = 2;",
    ),
  );
  assert.deepEqual(
    found.map((f) => f.split(":")[1]),
    ["1", "2", "3", "4"],
  );
});

test("check-comments > finds comments in Quint specs", () => {
  assert.equal(commentLines(diff("spec/voice.qnt", `${SLASHES} why`)).length, 1);
});

test("check-comments > a URL or a string with slashes is not a comment", () => {
  assert.deepEqual(
    commentLines(
      diff(
        "app/src/a.ts",
        'const u = "http:' + SLASHES + 'example.com";',
        "const re = /a\\/b/;",
      ),
    ),
    [],
  );
});

test("check-comments > finds hash comments in Python, shell and YAML, but not shebangs or directives", () => {
  assert.equal(commentLines(diff("voice/x.py", `${HASH} why`)).length, 1);
  assert.equal(commentLines(diff("voice/x.py", `x = 1  ${HASH} why`)).length, 1);
  assert.equal(commentLines(diff("k8s/a.yaml", `  ${HASH} why`)).length, 1);
  assert.deepEqual(
    commentLines(
      diff(
        "scripts/a.sh",
        `${HASH}!/bin/bash`,
        'echo "${#arr[@]}"',
        `import x  ${HASH} noqa: E402`,
      ),
    ),
    [],
  );
});

test("check-comments > CSS comments count; Markdown and removed lines do not", () => {
  assert.equal(commentLines(diff("app/ui/a.module.css", "/* why */")).length, 1);
  assert.deepEqual(commentLines(diff("docs/a.md", `${HASH} Title`)), []);
  assert.deepEqual(
    commentLines(
      [
        "+++ b/app/src/a.ts",
        "@@ -1,1 +0,0 @@",
        `-${SLASHES} removed`,
      ].join("\n"),
    ),
    [],
  );
});
