import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const client = fileURLToPath(new URL("../", import.meta.url));
const legacy = JSON.parse(readFileSync(new URL("./legacy-values.json", import.meta.url), "utf8"));

function report(message) {
  console.error(message);
  process.exitCode = 1;
}

const exclude = [
  "node_modules",
  "dist",
  "storybook-static",
  "test-results",
  "playwright-report",
  ".git",
  ".turbo",
].map((name) => `**/${name}/**`);
for (const path of globSync("**/*.[cC][sS][sS]", { cwd: root, exclude })) {
  if (path !== "apps/client/src/index.css")
    report(`${path}: use Tailwind. Only apps/client/src/index.css is allowed.`);
}

// Selector variants like has-[>svg]: and data-[state=open]: don't set CSS values.
const arbitrary = [
  /[\w-]+-\[[^\s\]]+\](?!:)/,
  /(?:min|max)-\[[^\s\]]+\]/,
  /\[@(?:media|container)\([^\s\]]+\)\]/,
  /(?<![\w-])\[[\w-]+:[^\s\]]+\](?!:)/,
  /[\w-]+-\((?:[\w-]+:)?--[\w-]+\)/,
];
const pattern = new RegExp(arbitrary.map((rule) => rule.source).join("|"), "g");
for (const path of globSync("src/**/*.{ts,tsx,js,jsx,html}", { cwd: client })) {
  const source = readFileSync(new URL("../" + path, import.meta.url), "utf8");
  const remaining = legacy[path] ?? {};
  for (const match of source.matchAll(pattern)) {
    const value = match[0];
    if (remaining[value] > 0) remaining[value]--;
    else
      report(
        `${path}:${source.slice(0, match.index).split("\n").length}: replace ${value} with a Tailwind utility or theme token.`,
      );
  }
  for (const [value, count] of Object.entries(remaining)) {
    if (count)
      report(`${path}: remove ${count} unused ${value} exception(s) from legacy-values.json.`);
  }
  delete legacy[path];
}
for (const path of Object.keys(legacy))
  report(`${path}: remove obsolete legacy-values.json entry.`);
