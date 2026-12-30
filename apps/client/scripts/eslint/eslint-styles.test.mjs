import assert from "node:assert/strict";
import test from "node:test";
import { ESLint } from "eslint";
import legacy from "./legacy-values.json" with { type: "json" };

const eslint = new ESLint({ cwd: import.meta.dirname + "/../.." });

async function lint(filePath, text) {
  const [result] = await eslint.lintText(text, { filePath });
  return result.messages;
}

test("allows selectors and reports arbitrary values at their source locations", async () => {
  for (const ext of ["ts", "tsx", "js", "jsx", "html"]) {
    const text =
      '"data-[state=open]:block has-[>svg]:flex"\n"p-[7px] min-[800px]:block [color:red] w-(--x) [@media(print)]:flex"';
    const messages = await lint("src/example." + ext, text);
    assert.equal(messages.length, 5);
    assert.ok(messages.every((m) => m.ruleId === "styles/tailwind-values"));
    assert.equal(messages[0].line, 2);
    assert.equal(messages[0].column, 2);
  }
});

test("counts exceptions independently on every lint pass", async () => {
  for (const [path, values] of Object.entries(legacy)) {
    const tokens = Object.entries(values).flatMap(([value, count]) => Array(count).fill(value));
    const source = JSON.stringify(tokens.join(" "));
    assert.deepEqual(await lint(path, source), []);
    const extra = await lint(path, JSON.stringify([...tokens, tokens[0]].join(" ")));
    assert.equal(extra.length, 1);
    assert.match(extra[0].message, /Replace/);
    const unused = await lint(path, "");
    assert.equal(unused.length, Object.keys(values).length);
    assert.ok(unused.every((m) => m.message.includes("unused")));
  }
});

test("flags deleted files in the manifest", async () => {
  const messages = await lint("scripts/eslint/legacy-values.json", '{"src/deleted.tsx":{}}');
  assert.ok(
    messages.some(
      (m) => m.ruleId === "styles/style-files" && m.message.includes("obsolete src/deleted.tsx"),
    ),
  );
});
