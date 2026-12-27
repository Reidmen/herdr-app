// The way back in to a machine that refused the key: its login runs in a space
// of its own on this computer (machine ""), since the machine that refuses can't
// run it. Mods that offer Log in carry copies of shared/login.js.
import { run } from "herdr";

export const logIn = (name) => run("space.new", { machine: "", name: `Log in to ${name}`, argv: ["hc", "machine", "login", name] });
