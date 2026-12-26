// What this computer is called: its own name, as another machine's row has one.
// The bar a layout always draws asks for it (keeper.js); everything that names a
// machine reads it here. Mods carry copies of shared/here.js.
import { exec, setShared, shared, window } from "herdr";

const KEY = "machine.here";
const UNKNOWN = "This computer";

// A network's part of the name says nothing about the computer: studio.local, studio.lan.
export const plain = (name) => name.trim().split(".")[0];

// Until the computer has answered once, it is only this one.
export const here = () => shared(KEY) || UNKNOWN;
// A machine's name; null is this computer.
export const machineName = (machine) => machine || here();

export async function learnHere() {
  // Not every Linux has `hostname`; every one has `uname`.
  const command = window()?.platform === "windows" ? ["hostname", []] : ["uname", ["-n"]];
  try {
    const { code, stdout } = await exec(...command);
    const name = code === 0 ? plain(stdout) : "";
    if (name && name !== shared(KEY)) setShared(KEY, name);
  } catch {}
}
