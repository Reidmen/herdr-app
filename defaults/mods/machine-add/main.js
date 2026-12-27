// Connect a machine over SSH, or add a device to your herd: a page in the
// place of the work area, beside the sidebar. Its line of steps says what it is
// and leads back; the cross at its end, or Esc, leaves.
import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, ScrollHandle } from "gpui-base";
import { hc, exec, home, readTextFile, settings, shared, theme, props, closeOverlay, run, spaces, terminals } from "herdr";
import { HerdAdd } from "./herd.js";
import { answerTo, callOff } from "./adding.js";
import { circle, pill } from "./button.js";
import { checkRows, found, needsPerson, outcome, wayPast } from "./checks.js";
import { field, segmented } from "./controls.js";
import { Copied } from "./copied.js";
import { atEdge, crumbs, pastLights } from "./page.js";
import { elapsed } from "./reason.js";
import { surfaces } from "./surface.js";

const I = (name) => `mods/workspace-chrome/${name}.svg`;
const shellArg = (target) => /^[a-z0-9_@%+=:,./-]+$/i.test(target) ? target : "'" + target.replace(/'/g, "'\\''") + "'";
// A host's row, and what stands over and under the hosts, with some of the page left free.
const ROW = 45, TOP = 26, AROUND = 46 + TOP + 96 + 102 + 66 + 22;
const mono = () => settings()?.font_family ?? "JetBrains Mono";

// An Include's files, as ssh finds them: ~ is home, a relative path is
// under ~/.ssh, and a pattern matches files (through sh; none where there's no sh).
async function includeFiles(value) {
  const paths = (value.match(/"[^"]*"|\S+/g) ?? [])
    .map((p) => p.replace(/^"|"$/g, ""))
    .map((p) => (p.startsWith("~/") ? `${home()}/${p.slice(2)}` : p.startsWith("/") || /^[a-z]:[\\/]/i.test(p) ? p : `${home()}/.ssh/${p}`));
  const files = [];
  for (const p of paths) {
    if (!/[*?[]/.test(p)) {
      files.push(p);
      continue;
    }
    // From a Windows program, Git's sh gets the pattern already expanded, one
    // argument per file, unless a space made it quoted: then sh expands it, and
    // takes a backslash as an escape. So read every argument, never split one
    // at its spaces, and give sh slashes.
    const glob = /^[a-z]:/i.test(p) ? p.replace(/\\/g, "/") : p;
    const r = await exec("sh", ["-c", 'IFS=; for p in "$@"; do for f in $p; do [ -f "$f" ] && printf "%s\\n" "$f"; done; done', "sh", glob]).catch(() => null);
    files.push(...(r?.stdout ?? "").split("\n").filter(Boolean));
  }
  return files;
}

// Host entries people can pick: named ones, not patterns, from the file
// and the files it includes (ssh stops 16 deep).
async function parseConfig(text, hosts = [], depth = 0) {
  let cur = null;
  for (const raw of (text ?? "").split("\n")) {
    const m = raw.trim().match(/^([^\s#=]+)\s*=?\s*(.*)$/);
    if (!m) continue;
    const [key, value] = [m[1].toLowerCase(), m[2].trim()];
    if (key === "host" || key === "match") {
      const names = key === "host" ? value.split(/\s+/).filter((h) => h && !/[*?!]/.test(h) && !hosts.some((x) => x.alias === h || x.aliases.includes(h))) : [];
      cur = names.length ? { alias: names[0], aliases: names.slice(1), hostname: null, user: null } : null;
      if (cur) hosts.push(cur);
    } else if (key === "include" && depth < 16) {
      for (const f of await includeFiles(value)) await parseConfig(await readTextFile(f).catch(() => null), hosts, depth + 1);
    } else if (cur && key === "hostname") cur.hostname = value;
    else if (cur && key === "user") cur.user = value;
  }
  return hosts;
}

const herdEnabled = () => Boolean(shared("herd.enabled"));

export default class MachineAdd extends View {
  init(_props, cx) {
    const options = props();
    this.fromSettings = options?.from === "settings";
    this.herdOn = herdEnabled();
    this.tab = !this.herdOn || options?.tab === "ssh" ? "ssh" : "herd";
    this.hosts = null;
    this.added = [];
    this.state = {}; // target -> "adding" | "failed"
    this.tries = {}; // target -> { at, off?, again? } while this page waits for hc's answer (adding.js)
    this.step = "host"; // host, checks, connected (the checks, all passed)
    this.target = ""; // what the checks are about
    this.why = {}; // target -> what hc refused with
    this.pending = new Set();
    this.refreshing = false;
    this.typed = "";
    this.input = InputState.new({ placeholder: "name or user@host" });
    this.input.on("change", (_e, cx) => { this.typed = this.input.value(); this.at = null; cx.notify(); });
    // Enter takes the host the arrows are on, else what was typed.
    this.input.on("submit", (_e, cx) => this.add(this.at ?? this.typed, cx));
    this.at = null; // the listed host the arrows are on
    this.list = ScrollHandle?.new?.();
    this.inputFocused = false;
    this.input.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });
    this.copied = new Copied(cx.timer);
    this.macs = {}; // target -> { name, core } for an added Mac
    this.opened = {};
    this.handle = cx.focus_handle();
    this.handle.focus();
    if (this.tab === "herd") this.herd = new HerdAdd(this, options, cx);
    else cx.timer.after(150, () => { if (this.tab === "ssh") this.input.focus(); });
    cx.spawn(async (cx) => {
      this.hosts = await parseConfig(await readTextFile(`${home()}/.ssh/config`).catch(() => null));
      await this.refresh();
      cx.notify();
    });
    // How long the checks have run, to the second.
    cx.timer.every(1000, (cx) => { if (this.step === "checks" && this.state[this.target] === "adding") cx.notify(); });
    cx.timer.every(3000, (cx) => {
      if ((!this.pending.size && !this.added.length) || this.refreshing) return;
      this.refreshing = true;
      cx.spawn(async (cx) => {
        try {
          await this.refresh();
          cx.notify();
        } finally {
          this.refreshing = false;
        }
      });
    });
  }

  async refresh() {
    const r = await hc(["machine", "ls", "--json"]).catch(() => null);
    try {
      this.added = r?.code === 0 ? (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary && !m.network) : [];
    } catch {
      this.added = [];
    }
    for (const target of this.pending) {
      // In the list isn't connected: one whose login was refused is there too.
      if (!this.added.some((m) => [m.target, m.name, m.host].includes(target) && !["needs_login", "unreachable"].includes(m.state))) continue;
      this.pending.delete(target);
      delete this.state[target];
      if (this.target === target) this.step = "connected";
      if (this.typed.trim() === target) {
        this.input.set_value("");
        this.typed = "";
      }
      await this.checkMac(target);
    }
  }

  isAdded(target) {
    return this.added.some((m) => m.target === target || m.name === target || m.host === target);
  }

  add(target, cx) {
    target = target.trim();
    if (!target || this.state[target] === "adding") return;
    this.tab = "ssh";
    this.pending.delete(target);
    delete this.why[target];
    this.at = null;
    this.state[target] = "adding";
    this.target = target;
    this.step = "checks";
    // The field is gone from view: Escape and Enter must still reach the page.
    this.handle?.focus();
    cx.notify();
    // Called off a moment ago and wanted again: hc is still at it.
    if (this.tries[target]) { Object.assign(this.tries[target], { off: false, again: true }); callOff(target, false); return; }
    const attempt = this.tries[target] = { at: Date.now() };
    cx.spawn(async (cx) => {
      const r = await answerTo(target, attempt, cx);
      delete this.tries[target];
      if (!r) {
        await this.refresh();
        cx.notify();
        return;
      }
      let why = null;
      try {
        why = r.code === 0 ? null : (JSON.parse(r.stdout || r.stderr).error ?? { message: (r.stderr || r.stdout).trim() });
      } catch {
        why = { message: (r.stderr || r.stdout || "it didn't answer").trim() };
      }
      if (!why) {
        if (this.target === target) this.step = "connected";
        delete this.state[target];
        this.input.set_value("");
        this.typed = "";
        await this.refresh();
        await this.checkMac(target);
      } else {
        this.why[target] = why;
        this.state[target] = "failed";
        // Done by hand in a terminal, it shows up in the list: watch for it.
        if (needsPerson(why)) this.pending.add(target);
      }
      await this.refresh();
      cx.notify();
    });
  }

  // macOS asks on its own screen before anything reads Desktop, Documents
  // or Downloads, and the asking program waits: say so once, with the way
  // to allow it for good.
  async checkMac(target) {
    const m = this.added.find((x) => x.target === target || x.name === target);
    if (!m) return;
    const r = await exec("sh", ["-c", 'uname; command -v herdr-core || echo "$HOME/.local/bin/herdr-core"'], { on: m.name }).catch(() => null);
    const [os, core] = (r?.stdout ?? "").trim().split("\n");
    if (os === "Darwin") this.macs[target] = { name: m.name, core: core ?? "~/.local/bin/herdr-core" };
  }

  // Something about the machine worth doing once, under its checks.
  advice(t, id, title, text, rest) {
    return v_flex().id(id).mx(16).mt(8).p(14).gap(8).rounded(9).bg(t.raised)
      .child(div().text_size(13.5).font_semibold().text_color(t.foreground).child(title))
      .child(div().text_size(12.5).line_height("17px").text_color(t.muted).child(text))
      .children(rest);
  }

  logoutCard(t, m) {
    const command = `sudo loginctl enable-linger -- ${shellArg(m.logout_linger_user ?? "<user>")}`;
    return this.advice(t, `ma-logout-${m.name}`, `Agents on ${m.name} stop when you disconnect`,
      `The server ends your programs when your last login closes, for example when your laptop sleeps. Run this on ${m.name} once:`, [
        h_flex().gap(8).items_center()
          .child(div().flex_1().min_w(0).text_size(12.5).font_family(mono()).text_color(t.foreground).child(command))
          .child(this.copied.pill(t, `ma-logout-copy-${m.name}`, command, "Copy", { small: true }))]);
  }

  macCard(t, target) {
    const mac = this.macs[target];
    return this.advice(t, `ma-mac-card-${mac.name}`, `${mac.name} is a Mac: allow its folders once`,
      "macOS asks on the Mac's own screen before an agent reads Desktop, Documents or Downloads, and waits until someone answers. Give herdr-core Full Disk Access there and it never asks again: in the list, press + and pick this file:", [
        div().text_size(12.5).font_family(mono()).text_color(t.foreground).child(mac.core),
        h_flex().gap(8).items_center().flex_wrap()
          .child(pill(t, `ma-mac-${target}`, "external-link", `Open the setting on ${mac.name}`, (_e, cx) => {
            exec("open", ["x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles"], { on: mac.name }).catch(() => null);
            this.opened[target] = true;
            cx.notify();
          }, { small: true }))
          .when(Boolean(this.opened[target]), (el) => el.child(div().text_size(12.5).text_color(t.dim).child("It's open on the Mac's screen.")))]);
  }

  dismiss(cx) {
    if (this.dismissing) return;
    const id = props().overlay;
    const finish = () => {
      closeOverlay(id);
      if (this.fromSettings) run("app.settings", { section: "machines" });
    };
    this.dismissing = true;
    if (!this.herd) { finish(); return; }
    cx.spawn(async () => {
      await this.herd.close();
      finish();
    });
    cx.notify();
  }

  close() {
    return this.herd?.close();
  }

  selectTab(tab, cx) {
    if (this.tab === tab) return;
    this.tab = tab;
    if (tab === "ssh") this.input.focus();
    else {
      this.input.blur();
      this.handle.focus();
      this.herd ??= new HerdAdd(this, {}, cx);
    }
    cx.notify();
  }

  tabs(t) {
    return h_flex().w_full().px(16).pb(20).justify_center()
      .child(segmented(t, "ma-tab", [["herd", "Your herd", "layers"], ["ssh", "Over SSH", "terminal"]], this.tab, (tab, cx) => this.selectTab(tab, cx)));
  }

  key(e, cx) {
    if (e.key === "escape") this.back(cx);
    else if ((e.key === "down" || e.key === "up") && this.tab === "ssh" && this.step === "host") this.walk(e.key === "down" ? 1 : -1, cx);
    // Off the field, Enter presses the blue one.
    else if (e.key === "enter" && this.tab === "ssh" && this.step !== "host" && this.handle?.is_focused?.() && this.main) this.main(e, cx);
    else return;
    cx.stop_propagation();
  }

  // Escape: from the checks back to the host, whether hc is at work or refused,
  // else out of the page.
  back(cx) {
    if (this.tab === "ssh" && this.step === "checks") this.callOff(cx);
    else this.dismiss(cx);
  }

  // Out of the page from any step: what hc is still at is called off, as Escape does.
  leave(cx) {
    if (this.tab === "ssh" && this.step === "checks" && this.state[this.target] === "adding") this.callOff(cx);
    this.dismiss(cx);
  }

  // Back to the host, with its name still there. hc goes on until it has its
  // answer; a machine it adds then is not kept.
  callOff(cx) {
    const target = this.target, attempt = this.tries[target];
    if (attempt) { attempt.off = true; callOff(target, true); }
    delete this.state[target];
    this.typed = target;
    this.input.set_value(target);
    this.goTo("host", cx);
  }

  goTo(step, cx) {
    this.step = step;
    if (step === "host") this.input.focus();
    else this.handle?.focus();
    cx.notify();
  }

  // Host, Checks, Connected: a picture and a word each, joined by a line. The
  // current one is blue, and says itself how it stands.
  stepper(t) {
    const failed = this.state[this.target] === "failed";
    const at = this.step === "host" ? 0 : 1;
    const checks = this.step === "connected" ? "check" : failed ? "alert-circle-filled" : at ? "spinner" : "check";
    return h_flex().flex_none().w_full().pt(8).px(26).pb(20).items_start().children([["host", "Host", "monitor"], ["checks", "Checks", checks], ["connected", "Connected", "plug"]].flatMap(([id, label, icon], i) => {
      const current = i === at, past = i < at;
      // A check that failed is told in the error colour, not as the step at work.
      const bad = current && failed;
      const fill = bad ? t.error ?? t.blocked : t.solid;
      const ink = bad ? t.background : current ? t.solid_foreground : past ? t.foreground : t.dim;
      const glyph = svg(I(icon)).size(20).text_color(ink);
      const node = v_flex().id(`ma-step-${id}`).w(76).flex_none().items_center().gap(7)
        .child(div().size(44).rounded(22).flex().items_center().justify_center().border_1()
          .border_color(current ? fill : t.border).bg(current ? fill : past ? t.raised : t.background)
          .child(icon === "spinner" ? glyph.spin(1600) : glyph))
        .child(div().text_size(13).line_height("17.5px").text_color(current ? t.foreground : past ? t.muted : t.dim).when(current, el => el.font_semibold()).child(label));
      // Back to the host: the one step that can be gone to.
      const step = past ? node.cursor_pointer().role("button").accessibility_label("Change the host").tooltip("Change the host")
        .tab_index(0).focus_ring(t.ring).on_click((_e, cx) => (this.state[this.target] === "adding" ? this.callOff(cx) : this.goTo("host", cx))) : node;
      // From circle to circle.
      return i ? [div().flex_1().h(1).mt(22).mx(-16).bg(t.border), step] : [step];
    }));
  }

  // The guide's list row: an icon, a name, a grey line under it, what stands at the end.
  row(t, id, icon, label, about, end) {
    return h_flex().id(id).w_full().flex_none().h(about ? ROW : 32).px(20).gap(10).items_center()
      .child(div().w(18).flex_none().flex().justify_center().child(svg(icon).size(16).flex_none().text_color(t.muted)))
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().text_size(13.5).line_height("18.2px").text_color(t.foreground).child(label))
        .when(Boolean(about), el => el.child(div().truncate().text_size(12.5).line_height("16.9px").text_color(t.dim).child(about))))
      .child(end);
  }

  offered() {
    return (this.hosts ?? []).filter(h => !this.isAdded(h.alias));
  }

  // From the field the arrows walk the listed hosts, each brought into view;
  // up from the first is the field again.
  walk(by, cx) {
    const hosts = this.offered();
    const to = Math.min(hosts.findIndex(h => h.alias === this.at) + by, hosts.length - 1);
    this.at = to < 0 ? null : hosts[to].alias;
    if (to >= 0) this.list?.scroll_to_item?.(to);
    this.input.focus();
    cx.notify();
  }

  // How tall the hosts may be: a long list scrolls by itself, so Next stays in sight.
  room() {
    return Math.max(2 * ROW, (this.height ?? Infinity) - AROUND);
  }

  hostStep(t) {
    const hosts = this.offered();
    this.main = null;
    return v_flex().w_full()
      .child(v_flex().pt(4).px(16).pb(24)
        .child(div().pl(4).pb(10).text_size(14).line_height("20.3px").text_color(t.muted).child("How SSH reaches it"))
        .child(field(t, this.input)))
      // hc can't tell what kind of machine a name is: the plain computer.
      .when(hosts.length > 0, el => el.child(v_flex().id("ma-hosts").w_full().flex_none().max_h(this.room()).overflow_y_scroll()
        .when(Boolean(this.list), list => list.track_scroll(this.list))
        .children(hosts.map(h => {
          const from = [h.user, h.hostname].filter(Boolean).join("@") || (h.aliases.length ? `also ${h.aliases.join(", ")}` : "");
          // Its pill is for the pointer: the arrows and Enter do the same without leaving the field.
          return this.row(t, `ma-row-${h.alias}`, I("monitor"), h.alias, from ? `${from}, from your SSH config` : "From your SSH config",
            pill(t, `ma-add-${h.alias}`, "plus", "Add", (_e, cx) => this.add(h.alias, cx), { small: true, passive: true }))
            .relative().when(h.alias === this.at, row => row.child(div().absolute().left(8).right(8).top(1).bottom(1).rounded(12).border_2().border_color(t.ring)));
        }))))
      .child(h_flex().pt(12).px(16)
        // The same as Enter: the host the arrows are on, else what was typed. With neither there is nothing to go on with.
        .child(pill(t, "ma-next", "arrow-right", "Next", (_e, cx) => this.add(this.at ?? this.typed, cx), { kind: "main", off: !(this.at ?? this.typed).trim() }).w_full()));
  }

  checkRow(t, { id, label, icon, state }) {
    const red = t.error ?? t.blocked;
    const [word, mark, color] = {
      ok: ["OK", "circle-check-filled", t.done],
      checking: ["Checking", "spinner", t.working],
      refused: ["Refused", "alert-circle-filled", red],
      missing: ["Missing", "alert-circle-filled", red],
      old: ["Too old", "alert-circle-filled", red],
      unknown: ["Not found", "alert-circle-filled", red],
      silent: ["No answer", "alert-circle-filled", red],
      failed: ["Not added", "alert-circle-filled", red],
    }[state];
    const glyph = svg(I(mark)).size(16).text_color(color);
    // How long is all that is known while hc works: no share of it.
    const since = this.tries[this.target]?.at;
    const said = state === "checking" && since ? `${word} ${elapsed(Date.now() - since)}` : word;
    return this.row(t, `ma-check-${id}`, icon, label, null, h_flex().flex_none().gap(5).items_center().text_size(13).font_semibold().text_color(color)
      .child(state === "checking" ? glyph.spin(1600) : glyph).child(said));
  }

  // Which machine this is about and how it stands, over its checks. Under it,
  // where that name leads by the person's SSH config.
  headline(t, said) {
    const h = (this.hosts ?? []).find(h => h.alias === this.target);
    const address = [h?.user, h?.hostname].filter(Boolean).join("@");
    return v_flex().id("ma-about").w_full().px(20).pb(12).gap(2)
      .child(div().text_size(18).line_height("24.3px").font_bold().text_color(t.foreground).child(said))
      .when(Boolean(address), el => el.child(div().truncate().text_size(13).line_height("17.5px").text_color(t.dim).child(address)));
  }

  // The two answers under a failed check, half the row each: what helps in blue.
  actions(left, right) {
    return h_flex().w_full().px(16).pt(10).gap(8).children([left, right].map(el => el.flex_1().min_w(0)));
  }

  checksStep(t) {
    const target = this.target, why = this.why[target];
    const failed = this.state[target] === "failed" && why;
    const column = v_flex().w_full().child(this.headline(t, outcome(failed ? why : "adding", target)))
      .children(checkRows(failed ? why : "adding").map(check => this.checkRow(t, check)));
    this.main = null;
    if (!failed) return column.child(h_flex().pt(10).px(16).child(pill(t, "ma-cancel", "x", "Cancel", (_e, cx) => this.callOff(cx)).w_full()));
    const { command, text } = wayPast(why, target, shellArg(target), this.isAdded(target));
    const retry = (kind) => pill(t, "ma-retry", "refresh-cw", "Retry", (_e, cx) => this.add(target, cx), { kind });
    const line = h_flex().w_full().flex_wrap().pt(4).px(20).text_size(14).line_height("20.7px").text_color(t.muted);
    if (!command) {
      this.main = (_e, cx) => this.goTo("host", cx);
      return column.child(line.child(div().min_w(0).child(text)))
        .child(this.actions(pill(t, "ma-back", "pencil", "Change the host", this.main, { kind: "main" }), retry("neutral")));
    }
    this.main = (_e, cx) => this.copied.copy(command, cx);
    return column
      .child(line.child("Run\u00a0").child(div().min_w(0).text_size(13).font_family(mono()).child(command)).child(", then retry."))
      .child(this.actions(this.copied.pill(t, `ma-copy-${target}`, command, "Copy command", { kind: "main" }), retry("neutral")));
  }

  connectedStep(t) {
    const m = this.added.find(x => x.target === this.target || x.name === this.target || x.host === this.target);
    const name = m?.name ?? this.target;
    const running = found(terminals(), name);
    const first = spaces().find(s => s.machine === name);
    const agent = terminals().find(k => k.state === "live" && k.address.startsWith(`${name}/`) && k.program?.agent);
    const go = (command, args) => () => { closeOverlay(props().overlay); run(command, args); };
    // An agent that runs there without a space is looked at where it is.
    this.main = first ? go("space.select", { id: first.id })
      : agent ? go("terminal.peek", { terminal: agent.address })
        : go("space.new", { machine: name });
    const label = first ? "Show its spaces" : agent ? `Open ${agent.program.name}` : "New space there";
    return v_flex().w_full().child(this.headline(t, outcome("ok", name)))
      .children(checkRows("ok").map(check => this.checkRow(t, check)))
      .child(h_flex().id("ma-found").pt(4).px(20).gap(20).items_center().text_size(14).line_height("20.3px").text_color(t.muted)
        .when(!running.length, el => el.child("Nothing is running there yet."))
        .children(running.map(g => h_flex().id(`ma-found-${g.key}`).flex_none().gap(7).items_center().tooltip(`${g.name}: ${g.count}`)
          .child(g.icon && !g.tint ? image(g.icon).size(20) : svg(g.icon ?? "icons/agent.svg").size(20).text_color(t.muted))
          .child(String(g.count)))))
      .when(Boolean(this.macs[this.target]), (el) => el.child(this.macCard(t, this.target)))
      .when(m?.keeps_running_after_logout === false, el => el.child(this.logoutCard(t, m)))
      .child(h_flex().pt(10).px(16).child(pill(t, "ma-show", first ? "layers" : agent ? "eye" : "plus", label, this.main, { kind: "main" }).w_full()));
  }

  ssh(t) {
    return v_flex().w_full()
      .child(this.stepper(t))
      .child(this.step === "host" ? this.hostStep(t) : this.step === "checks" ? this.checksStep(t) : this.connectedStep(t));
  }

  render() {
    const colors = theme();
    const t = { ...colors, ...surfaces(colors) };
    // From Settings the way back is its first step. The cross is the same everywhere.
    const steps = [...(this.fromSettings ? [{ icon: "settings", label: "Settings", go: cx => this.leave(cx) }] : []),
      { icon: this.fromSettings ? null : "plug", label: "Connect a machine" }];
    return v_flex().id("machine-add").track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .on_action("overlay.close", (_e, cx) => { this.back(cx); cx.stop_propagation(); })
      .on_size_change(({ height }, cx) => {
        const tall = height / (settings()?.zoom ?? 1);
        if (tall !== this.height) { this.height = tall; cx.notify(); }
      })
      .relative().size_full().min_h(0).bg(t.background).text_color(t.foreground)
      .child(crumbs(t, steps, { left: atEdge() ? pastLights() : 18, end: circle(t, "ma-close", "x", "Close", (_e, cx) => this.leave(cx), { glyph: 16, over: t.raised }) }))
      // The column of the guide: 480 wide in the middle, 72 from the top whatever the step.
      .child(div().id("ma-scroll").flex_1().min_h(0).overflow_y_scroll()
        .child(v_flex().w_full().max_w(this.tab === "ssh" ? 480 : 640).mx_auto().pt(TOP).pb(22)
          .when(this.dismissing, el => el.child(div().px(20).text_size(14).text_color(t.muted).child("Closing…")))
          .when(!this.dismissing, el => el.when(this.herdOn, row => row.child(this.tabs(t)))
            .child(this.tab === "ssh" ? this.ssh(t) : div().px(16).child(this.herd.render(t))))));
  }
}
