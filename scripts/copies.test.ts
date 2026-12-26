// A mod can't import another's file, so shared logic is copied beside each user.
// Files are found by name: a new copy is checked without being listed here.
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const root = join(import.meta.dir, "..", "defaults");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const files = [...new Bun.Glob("{mods,frame}/**/*.js").scanSync(root)].sort();
// Names two mods use for different things: each mod's view, each screen's notes,
// and the herd page of Settings beside the herd tab of Add a machine.
const OWN = ["main.js", "release-notes.js", "herd.js"];

test("every file that several mods carry is the same file", () => {
  const byName = Map.groupBy(files.filter((path) => !OWN.includes(basename(path))), (path) => basename(path));
  const copied = [...byName].filter(([, paths]) => paths.length > 1);
  // The check must be looking at something.
  expect(copied.map(([name]) => name).sort()).toEqual(expect.arrayContaining(["button.js", "esc.js", "keeper.js", "motion.js", "name.js", "reason.js", "sidebar.js"]));
  const drifted = copied.flatMap(([, [first, ...rest]]) => rest.filter((path) => read(path) !== read(first)).map((path) => `${path} differs from ${first}`));
  expect(drifted).toEqual([]);
});

test("every file a mod imports from beside it is there", () => {
  const missing = files.flatMap((path) => [...read(path).matchAll(/^import .*from "(\.[^"]+)";/gm)]
    .filter(([, target]) => !existsSync(join(root, dirname(path), target))).map(([, target]) => `${path}: ${target}`));
  expect(missing).toEqual([]);
});
