// Which address a Sign in request may open: it comes from a program's message.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { loadMod } from "./mods.ts";

const source = readFileSync(new URL("../defaults/mods/sheet-side/link.js", import.meta.url), "utf8").replace(/^export /gm, "");
const signInLink = new Function(`${source}\nreturn signInLink;`)();

test("an https link is offered with its host", () => {
  expect(signInLink("Open https://Example.com/device?code=AB12 to sign in")).toEqual({ url: "https://Example.com/device?code=AB12", host: "example.com" });
  expect(signInLink("https://login.example.com:8443/a.")).toEqual({ url: "https://login.example.com:8443/a", host: "login.example.com" });
  expect(signInLink("Sign in (https://example.com/x)")?.url).toBe("https://example.com/x");
});

test("nothing but plain https is offered", () => {
  for (const message of [
    "Open the sign-in link", "", undefined,
    "http://example.com/device", "file:///etc/passwd", "javascript:alert(1)", "ssh://example.com",
    "https://example.com@evil.example/login", "https://user:pw@example.com",
    "https://exаmple.com/", "https://localhost/", "https://", "xhttps://example.com",
    "https://example.com\\@evil.example", "https://exa mple.com",
  ]) expect(signInLink(message as string), String(message)).toBeNull();
});

test("the Sign in row names the host before it opens anything", () => {
  const source = readFileSync(new URL("../defaults/mods/sheet-side/agents.js", import.meta.url), "utf8");
  const start = source.indexOf("  requestLine(t, a, state, request, verb, whole = request) {");
  const method = source.slice(start, source.indexOf("\n  }\n", start) + 4);
  const made: any[] = [];
  const el = (): any => {
    const node: any = { calls: {} as Record<string, any[]>, kids: [] as any[] };
    const proxy: any = new Proxy(node, { get: (_, k: string) => k in node ? node[k] : (...args: any[]) => {
      if (k === "child") node.kids.push(args[0]);
      else if (k === "when") { if (args[0]) args[1](proxy); }
      else node.calls[k] = args;
      return proxy;
    } });
    made.push(proxy);
    return proxy;
  };
  const view = new Function("h_flex", "div", "svg", "line", "mono", "signInLink",
    `return ({ ${method.trim()} });`)(el, el, el, (e: any) => e, () => "mono", signInLink);
  const opened: string[] = [];
  const texts = (n: any): string[] => typeof n === "string" ? [n] : n.kids.flatMap(texts);
  const press = () => made.find((n) => n.calls.on_click);

  // An address longer than a request may be shown is still opened whole.
  const reason = loadMod("defaults/mods/sheet-side/reason.js", "{ reader }", {});
  const url = `https://example.com/oauth?state=${"x".repeat(900)}`;
  const t = { address: "t2", state: "live", report: { state: "blocked", kind: "auth", msg: `Open ${url}` } };
  const seen = reason.reader([{ address: "t2", status: "blocked" }], [t], [], {}, 0)("t2");
  expect([seen.state, seen.request.length]).toEqual(["signin", 240]);
  view.requestLine({}, { address: "t2" }, seen.state, seen.request, null, seen.whole);
  press().calls.on_click[0]({}, { stop_propagation() {}, open_url: (u: string) => opened.push(u) });
  expect(opened.splice(0)).toEqual([url]);
  made.length = 0;

  const row = view.requestLine({}, { address: "t1" }, "signin", "Open https://example.com/device?c=1", null);
  expect(texts(row)).toEqual(["Open example.com"]);
  expect(press().calls.tooltip).toEqual(["https://example.com/device?c=1"]);
  press().calls.on_click[0]({}, { stop_propagation() {}, open_url: (u: string) => opened.push(u) });
  expect(opened).toEqual(["https://example.com/device?c=1"]);

  // Never cut: its end says whose it is.
  made.length = 0;
  const long = `accounts.google.com.${"a".repeat(40)}.evil.example`;
  expect(texts(view.requestLine({}, { address: "t1" }, "signin", `Open https://${long}/device`, null))).toEqual([`Open ${long}`]);
  for (const n of made) for (const cut of ["truncate", "overflow_hidden", "whitespace_nowrap", "line_clamp", "h", "max_h"]) expect(n.calls[cut], cut).toBeUndefined();

  for (const [state, message] of [["signin", "Open http://example.com"], ["permission", "Run curl https://example.com"]]) {
    made.length = 0;
    expect(texts(view.requestLine({}, { address: "t1" }, state, message, null))).toEqual([message]);
    expect(press()).toBeUndefined();
  }
});
