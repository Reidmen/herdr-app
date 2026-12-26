// `bun run test:scripts` is what CI runs: a test file nobody listed never runs.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
// Files the list leaves out, and why.
const ELSEWHERE: Record<string, string> = {
  "scripts/docs.test.ts": "CI runs it in its own step, with scripts/docs.ts check",
};

test("every script test is in test:scripts, or left out with a reason", () => {
  const run: string[] = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts["test:scripts"].split(" ").filter((word: string) => word.endsWith(".test.ts"));
  const all = [...new Bun.Glob("scripts/**/*.test.ts").scanSync(root)];
  expect(all.length).toBeGreaterThan(20);
  expect(new Set(run).size).toBe(run.length);
  expect([...run, ...Object.keys(ELSEWHERE)].sort()).toEqual(all.sort());
});
