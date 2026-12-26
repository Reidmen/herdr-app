// Loads a mod's file for a test as the app does: with the files it imports from
// beside it, each in a scope of its own. What comes from the app (herdr,
// gpui-kit, gpui-base) is the test's: `globals` by name. A name given there
// also stands in for one from a file beside it.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const root = join(import.meta.dir, "..");
const IMPORT = /^import ([\s\S]*?) from "([^"]+)";\n/gm;

export function loadMod(path: string, result: string, globals: Record<string, unknown> = {}): any {
  const loaded = new Map<string, any>();
  const load = (file: string, give: string): any => {
    const text = readFileSync(join(root, file), "utf8");
    const names: Record<string, unknown> = { ...globals };
    for (const [, what, from] of text.matchAll(IMPORT)) {
      const wanted = [...what.replace(/[{}]/g, "").split(",")].map((name) => name.trim()).filter(Boolean)
        .map((name) => name.split(/\s+as\s+/)).map(([name, as = name]) => [name, as]);
      const beside = from.startsWith(".") ? join(dirname(file), from) : null;
      for (const [name, as] of wanted) {
        if (as in globals) continue;
        if (!beside) { names[as] = undefined; continue; }
        if (!loaded.has(beside)) {
          const source = readFileSync(join(root, beside), "utf8");
          // One `export const A = 1, B = 2` names them all.
          const exported = [...source.matchAll(/^export (?:default )?(?:async )?(?:function|class|const|let) (\w+)(.*)$/gm)]
            .flatMap(([, one, rest]) => [one, ...[...rest.matchAll(/, ([A-Z]\w*) = [\d.]+/g)].map(([, more]) => more)]);
          loaded.set(beside, load(beside, `{ ${[...new Set(exported)].join(", ")} }`));
        }
        names[as] = loaded.get(beside)[name];
      }
    }
    // A file's own names are its own, whatever the test gives.
    for (const [, own] of text.matchAll(/^(?:export )?(?:default )?(?:async )?(?:function|class|const|let) (\w+)/gm)) delete names[own];
    const code = text.replace(IMPORT, "").replace(/^export default /gm, "").replace(/^export /gm, "");
    return new Function(...Object.keys(names), `${code}\nreturn ${give};`)(...Object.values(names));
  };
  return load(path, result);
}
