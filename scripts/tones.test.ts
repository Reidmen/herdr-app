// Onyx and Chalk give failures, warnings and running work three colours: a
// failure is drawn with `error` (or `blocked` where a theme names none), a
// warning with `blocked`, and `working` only for work that runs.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (path: string) => readFileSync(join(import.meta.dir, "..", "defaults", path), "utf8");

test("a failure's words are never drawn in the colour of a request", () => {
  for (const path of ["mods/worktree/main.js", "frame/welcome/main.js"]) {
    expect(read(path).match(/text_color\(t\.blocked\)/g), path).toBeNull();
  }
  expect(read("frame/settings/main.js")).toContain("bg(alpha(t.error ?? t.blocked, 0.07))");
  expect(read("frame/settings/pages/herd.js").match(/color = t\.blocked;/g)).toHaveLength(2); // paused and update needed: warnings
});

test("a warning pill takes the warning colour, not the colour of running work", () => {
  const calls: [string, unknown][] = [];
  const el: any = new Proxy({}, { get: (_t, key: string) => (value: unknown) => { calls.push([key, value]); return el; } });
  const div = () => el;
  const pill = new Function("div", "alpha", `${read("frame/settings/ui.js").match(/pill\(t, label, tone = "muted"\) \{[\s\S]*?\n  \},/)![0].replace(/^pill/, "return function pill").replace(/,$/, "")}`)(div, (color: string, share: number) => `${color} at ${share}`);
  pill({ blocked: "amber", working: "blue" }, "Limited", "warn");
  expect(calls).toContainEqual(["text_color", "amber"]);
  expect(calls).toContainEqual(["bg", "amber at 0.1"]);
});
