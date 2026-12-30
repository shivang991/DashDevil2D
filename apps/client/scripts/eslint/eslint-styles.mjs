import { fileURLToPath } from "node:url";
import { globSync, readFileSync } from "node:fs";
import { relative, sep } from "node:path";

const client = new URL("../../", import.meta.url);
const legacy = JSON.parse(readFileSync(new URL("legacy-values.json", import.meta.url), "utf8"));

const exclude = [
  "node_modules",
  "dist",
  "storybook-static",
  "test-results",
  "playwright-report",
  ".git",
  ".turbo",
].map((name) => `**/${name}/**`);

// Selector variants like has-[>svg]: and data-[state=open]: don't set CSS values.
const arbitrary = [
  /[\w-]+-\[[^\s\]]+\](?!:)/,
  /(?:min|max)-\[[^\s\]]+\]/,
  /\[@(?:media|container)\([^\s\]]+\)\]/,
  /(?<![\w-])\[[\w-]+:[^\s\]]+\](?!:)/,
  /[\w-]+-\((?:[\w-]+:)?--[\w-]+\)/,
];
const pattern = new RegExp(arbitrary.map((rule) => rule.source).join("|"), "g");

const tailwindValues = {
  create(context) {
    const path = relative(fileURLToPath(client), context.filename).split(sep).join("/");
    const remaining = { ...legacy[path] };
    const source = context.sourceCode;
    return {
      Program(node) {
        for (const match of source.text.matchAll(pattern)) {
          const value = match[0];
          if (remaining[value] > 0) {
            remaining[value]--;
            continue;
          }
          context.report({
            loc: {
              start: source.getLocFromIndex(match.index),
              end: source.getLocFromIndex(match.index + value.length),
            },
            message: `Replace ${value} with a Tailwind utility or theme token.`,
          });
        }
        for (const [value, count] of Object.entries(remaining)) {
          if (count)
            context.report({
              node,
              message: `Remove ${count} unused ${value} exception(s) from legacy-values.json.`,
            });
        }
      },
    };
  },
};

// Run once on the exception manifest, including paths outside ESLint's client file set.
const styleFiles = {
  create(context) {
    return {
      Program(node) {
        const root = new URL("../../", client);
        for (const file of globSync("**/*.[cC][sS][sS]", { cwd: root, exclude })) {
          const path = file.split(sep).join("/");
          if (path !== "apps/client/src/index.css")
            context.report({
              node,
              message: `${path}: only apps/client/src/index.css is allowed.`,
            });
        }
        const files = new Set(
          globSync("src/**/*.{ts,tsx,js,jsx,html}", { cwd: client }).map((p) =>
            p.split(sep).join("/"),
          ),
        );
        for (const path of Object.keys(JSON.parse(context.sourceCode.text))) {
          if (!files.has(path)) context.report({ node, message: `Remove obsolete ${path} entry.` });
        }
      },
    };
  },
};

// HTML and the manifest only need source text, not a JavaScript syntax tree.
export const textParser = {
  parse(text) {
    const lines = text.split(/\r\n?|\n|\u2028|\u2029/);
    return {
      type: "Program",
      body: [],
      tokens: [],
      comments: [],
      range: [0, text.length],
      loc: {
        start: { line: 1, column: 0 },
        end: { line: lines.length, column: lines.at(-1).length },
      },
    };
  },
};

export const styles = { rules: { "tailwind-values": tailwindValues, "style-files": styleFiles } };
