// What this computer is called: its own name, as another machine's row has one.
// The bar a layout always draws asks for it (keeper.js); everything that names a
// machine reads it here. Mods carry copies of shared/here.js.
import { hc, setShared, shared } from "herdr";

const KEY = "machine.here";
const UNKNOWN = "This computer";

// A network's part of the name says nothing about the computer: studio.local, studio.lan.
export const plain = (name) => name.trim().split(".")[0];

// Until the computer has answered once, it is only this one.
export const here = () => shared(KEY) || UNKNOWN;
// A machine's name; null is this computer.
export const machineName = (machine) => machine || here();

// herdr-core knows the name it runs under on every system, and other machines
// call this one by it. Asked once, when a layout's bar starts.
export async function learnHere() {
  try {
    const { code, stdout } = await hc(["--json", "server", "status"]);
    const name = code === 0 ? plain(JSON.parse(stdout).core?.name ?? "") : "";
    if (name && name !== shared(KEY)) setShared(KEY, name);
  } catch {}
}
