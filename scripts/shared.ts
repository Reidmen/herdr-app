// Writes the copies of the files several mods carry. A mod can't import another
// mod's file, so each keeps a copy beside it; the one to edit is in shared/.
//
//   bun scripts/shared.ts            write every copy that differs
//   bun scripts/shared.ts --check    only say which differ, and fail if any does
//   bun scripts/shared.ts button.js mods/my-mod    give a mod its first copy
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const here = join(import.meta.dir, "..");
export const names = (root = here) => readdirSync(join(root, "shared")).filter((name) => name.endsWith(".js")).sort();
// A copy is any file of that name in a mod's or a screen's folder.
export const copies = (name: string, root = here) => [...new Bun.Glob(`{mods,frame}/*/${name}`).scanSync(join(root, "defaults"))].sort().map((path) => `defaults/${path}`);

export function stale(root = here): { name: string; path: string }[] {
  return names(root).flatMap((name) => {
    const text = readFileSync(join(root, "shared", name), "utf8");
    return copies(name, root).filter((path) => readFileSync(join(root, path), "utf8") !== text).map((path) => ({ name, path }));
  });
}

// Writes every copy that differs, and returns them.
export function write(root = here) {
  const found = stale(root);
  for (const { name, path } of found) writeFileSync(join(root, path), readFileSync(join(root, "shared", name)));
  return found;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const check = args[0] === "--check";
  if (!check && args.length) {
    const [name, mod] = args;
    if (args.length !== 2 || !names().includes(name) || !existsSync(join(here, "defaults", mod))) {
      console.error(`usage: bun scripts/shared.ts [--check | <${names().join("|")}> mods/<name>]`);
      process.exit(2);
    }
    writeFileSync(join(here, "defaults", mod, name), readFileSync(join(here, "shared", name)));
  }
  const found = check ? stale() : write();
  for (const { name, path } of found) console.log(`${check ? "differs from" : "written from"} shared/${name}: ${path}`);
  if (check && found.length) {
    console.error("edit the file in shared/, then run: bun scripts/shared.ts");
    process.exit(1);
  }
}
