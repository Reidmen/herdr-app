// A mod can't import another's file, so shared logic is copied beside each user
// from shared/ (scripts/shared.ts writes the copies).
// Files are found by name: a new copy is checked without being listed here.
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { names, stale, write } from "./shared.ts";

const root = join(import.meta.dir, "..", "defaults");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const files = [...new Bun.Glob("{mods,frame}/**/*.js").scanSync(root)].sort();
// Names two mods use for different things: each mod's view, each screen's notes,
// and the herd page of Settings beside the herd tab of Add a machine.
const OWN = ["main.js", "release-notes.js", "herd.js"];

test("every file that several mods carry is a current copy of the one in shared/", () => {
  const byName = Map.groupBy(files.filter((path) => !OWN.includes(basename(path))), (path) => basename(path));
  const copied = [...byName].filter(([, paths]) => paths.length > 1).map(([name]) => name).sort();
  // Nothing is carried twice without a source, and every source is carried.
  expect(names()).toEqual(copied);
  expect(stale().map(({ name, path }) => `${path} differs from shared/${name}: edit that one, then run bun scripts/shared.ts`)).toEqual([]);
});

test("the script finds a copy that drifted and writes it again, and leaves a file of its own alone", () => {
  const root = mkdtempSync(join(tmpdir(), "herdr-shared-"));
  const put = (path: string, text: string) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
  put("shared/a.js", "one");
  put("defaults/mods/x/a.js", "one");
  put("defaults/mods/y/a.js", "two");
  put("defaults/frame/z/a.js", "three");
  put("defaults/mods/x/main.js", "own");
  const drifted = [{ name: "a.js", path: "defaults/frame/z/a.js" }, { name: "a.js", path: "defaults/mods/y/a.js" }];
  expect(stale(root)).toEqual(drifted);
  expect(write(root)).toEqual(drifted);
  expect(stale(root)).toEqual([]);
  expect(readFileSync(join(root, "defaults/mods/x/main.js"), "utf8")).toBe("own");
  rmSync(root, { recursive: true });
});

test("every file a mod imports from beside it is there", () => {
  const missing = files.flatMap((path) => [...read(path).matchAll(/^import .*from "(\.[^"]+)";/gm)]
    .filter(([, target]) => !existsSync(join(root, dirname(path), target))).map(([, target]) => `${path}: ${target}`));
  expect(missing).toEqual([]);
});
