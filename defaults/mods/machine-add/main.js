// Add a device to your herd or connect a machine over SSH.
import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextView } from "gpui-base";
import { hc, exec, home, readTextFile, shared, theme, props, closeOverlay, run, spaces, terminals } from "herdr";
import { HerdAdd } from "./herd.js";
import { alpha, pill } from "./button.js";
import { CHECKS, checkStates, found, fixCommand, needsPerson } from "./checks.js";

const I = (name) => `mods/workspace-chrome/${name}.svg`;
const shellArg = (target) => /^[a-z0-9_@%+=:,./-]+$/i.test(target) ? target : "'" + target.replace(/'/g, "'\\''") + "'";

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

function rgb(hex) {
  const value = hex.slice(1, 7);
  return [0, 2, 4].map(offset => parseInt(value.slice(offset, offset + 2), 16));
}

function mix(from, to, amount) {
  const end = rgb(to);
  return "#" + rgb(from).map((value, i) =>
    Math.round(value + (end[i] - value) * amount).toString(16).padStart(2, "0")
  ).join("");
}

function luminance(color) {
  const [r, g, b] = rgb(color).map(value => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const light = Math.max(a, b);
  const dark = Math.min(a, b);
  return (light + 0.05) / (dark + 0.05);
}

// Keep the surface and text colors in sync with Settings, which loads separately.
export function surfaces(t) {
  // Some layouts use a terminal background that cannot carry chrome text.
  const foregroundLuminance = luminance(t.foreground);
  const base = [t.background, t.popover, t.surface].find(color =>
    color && contrast(foregroundLuminance, luminance(color)) >= 4.5
  ) ?? t.background;
  const dark = luminance(base) < 0.179;
  const tintInk = contrast(foregroundLuminance, luminance(base)) >= 4.5
    ? t.foreground : dark ? "#ffffff" : "#000000";
  const tint = amount => mix(base, tintInk, amount);
  const canvas = dark ? base : tint(0.033);
  const card = dark ? tint(0.055) : base;
  const canvasLuminance = luminance(canvas);
  const cardLuminance = luminance(card);
  const ink = cardLuminance < 0.179 ? "#ffffff" : "#000000";
  const readable = color => {
    if (!color) return ink;
    for (let step = 0; step < 10; step++) {
      const candidate = step === 0 ? color : mix(color, ink, step / 10);
      const light = luminance(candidate);
      if (contrast(light, canvasLuminance) >= 4.5 && contrast(light, cardLuminance) >= 4.5) return candidate;
    }
    return ink;
  };
  const foreground = readable(t.foreground);
  const muted = readable(t.muted);
  const dim = readable(tint(dark ? 0.55 : 0.61));
  const danger = readable(t.error ?? t.blocked);
  const plate = tint(dark ? 0.11 : 0.055);
  const plateHover = tint(dark ? 0.17 : 0.095);
  return { canvas, card, plate, plateHover, foreground, muted, dim, danger };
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
    this.state = {}; // target -> "adding" | error text
    this.step = "host"; // host, checks, connected
    this.target = ""; // what the checks are about
    this.why = {}; // target -> what hc refused with
    this.pending = new Set();
    this.refreshing = false;
    this.typed = "";
    this.input = InputState.new({ placeholder: "name or user@host" });
    this.input.on("change", (_e, cx) => { this.typed = this.input.value(); cx.notify(); });
    this.input.on("submit", (_e, cx) => this.add(this.typed, cx));
    this.inputFocused = false;
    this.input.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });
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
      if (!this.isAdded(target)) continue;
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
    this.state[target] = "adding";
    this.target = target;
    this.step = "checks";
    // The field is gone from view: Escape must still reach the dialog.
    this.handle?.focus();
    cx.notify();
    cx.spawn(async (cx) => {
      const r = await hc(["machine", "add", target, "--json"]).catch((e) => ({ code: 1, stderr: String(e), stdout: "" }));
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
      } else if (needsPerson(why)) {
        this.why[target] = why;
        const quoted = shellArg(target);
        this.pending.add(target);
        this.state[target] = `Couldn't add ${target} here: it needs you to answer something (a password, a new host key, or installing herdr-core there). Run \`hc machine add ${quoted}\` in a terminal. \`hc machine --help\` shows the options.`;
      } else {
        this.why[target] = why;
        this.state[target] = why.message || "it didn't work";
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

  logoutCard(t, m) {
    const command = `sudo loginctl enable-linger -- ${shellArg(m.logout_linger_user ?? "<user>")}`;
    return v_flex().id(`ma-logout-${m.name}`).mx(10).mb(8).p(12).gap(8).rounded(10)
      .bg(alpha(t.blocked, 0.08)).border_1().border_color(alpha(t.blocked, 0.25))
      .child(div().text_size(12.8).font_semibold().text_color(t.foreground).child(`Agents on ${m.name} stop when you disconnect`))
      .child(div().text_size(12.5).line_height("18px").text_color(t.muted)
        .child("The server ends your programs when your last login closes, for example when your laptop sleeps."))
      .child(div().text_size(12.5).text_color(t.muted).child(`Run this on ${m.name} once:`))
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().min_w(0).text_size(12).text_color(t.foreground).child(command))
        .child(this.copyPill(t, `ma-logout-copy-${m.name}`, command)));
  }

  copyPill(t, id, command, label = "Copy") {
    const copied = this.copiedCommand === command;
    return pill(t, id, copied ? "check" : "copy", copied ? "Copied" : label,
      (_e, cx) => { cx.write_to_clipboard(command); this.copiedCommand = command; cx.notify(); }, { small: true });
  }

  macCard(t, target) {
    const mac = this.macs[target];
    return v_flex()
      .mx(10)
      .mb(8)
      .p(12)
      .gap(8)
      .rounded(10)
      .bg(alpha(t.blocked, 0.08))
      .border_1()
      .border_color(alpha(t.blocked, 0.25))
      .child(div().text_size(12.8).font_semibold().text_color(t.foreground).child(`${mac.name} is a Mac: allow its folders once`))
      .child(
        div()
          .text_size(12.5)
          .line_height("18px")
          .text_color(t.muted)
          .child("macOS asks on the Mac's own screen before an agent reads Desktop, Documents or Downloads, and waits until someone answers. Give herdr-core Full Disk Access there and it never asks again: in the list, press + and pick this file:"),
      )
      .child(div().px(8).py(4).rounded(6).bg(t.canvas).border_1().border_color(t.border).text_size(12).text_color(t.foreground).child(mac.core))
      .child(
        h_flex()
          .gap(8)
          .items_center()
          .child(pill(t, `ma-mac-${target}`, "external-link", `Open the setting on ${mac.name}`, (_e, cx) => {
            exec("open", ["x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles"], { on: mac.name }).catch(() => null);
            this.opened[target] = true;
            cx.notify();
          }, { kind: "main", small: true }))
          .when(Boolean(this.opened[target]), (el) => el.child(div().text_size(12).text_color(t.dim).child("It's open on the Mac's screen."))),
      );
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
    return h_flex().gap(3).p(3).rounded(8).bg(t.canvas)
      .children([["herd", "Your herd"], ["ssh", "Over SSH"]].map(([tab, label]) =>
        h_flex().id("ma-tab-" + tab).flex_1().h(29).gap(7).items_center().justify_center().rounded(6)
          .cursor_pointer().hover(s => s.bg(t.plateHover))
          .when(this.tab === tab, el => el.bg(t.plate).text_color(t.foreground))
          .when(this.tab !== tab, el => el.text_color(t.muted))
          .on_click((_e, cx) => this.selectTab(tab, cx))
          .child(div().text_size(13).font_medium().child(label))
          .when(tab === "herd" && this.herd?.status?.joined === false, el => el.child(div().px(5).rounded(4).bg(alpha(t.accent, 0.14))
            .text_color(t.accent).text_size(10).child("Recommended")))));
  }

  key(e, cx) {
    if (e.key === "escape") { this.dismiss(cx); cx.stop_propagation(); }
  }

  message(t, target) {
    const text = String(this.state[target]).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return div().text_size(12).line_height("18px").text_color(t.muted)
      .child(TextView.html(`ma-message-${target}`, `<span>${text}</span>`).selectable(true));
  }

  goTo(step, cx) {
    this.step = step;
    if (step === "host") this.input.focus();
    else this.handle?.focus();
    cx.notify();
  }

  // Host, Checks, Connected: a picture and a word each, the current one blue.
  stepper(t) {
    const at = ["host", "checks", "connected"].indexOf(this.step);
    const busy = this.step === "checks" && this.state[this.target] === "adding";
    const failed = this.step === "checks" && !busy && Boolean(this.state[this.target]);
    const steps = [["host", "Host", "monitor"], ["checks", "Checks", "check"], ["connected", "Connected", "plug"]];
    return h_flex().w_full().items_start().children(steps.flatMap(([id, label, icon], i) => {
      const current = i === at;
      const ink = current ? t.solid_foreground : i < at ? t.foreground : t.dim;
      const glyph = svg(I(current && busy ? "spinner" : current && failed ? "alert-circle-filled" : icon)).size(20).text_color(ink);
      const node = v_flex().id(`ma-step-${id}`).w(76).flex_shrink(0).items_center().gap(8)
        .child(div().size(44).rounded(22).flex().items_center().justify_center().border_1()
          .border_color(current ? t.solid : t.border).bg(current ? t.solid : i < at ? t.plate : "#00000000")
          .child(current && busy ? glyph.spin(1600) : glyph))
        .child(div().text_size(12).text_color(current ? t.foreground : t.muted).when(current, el => el.font_semibold()).child(label));
      // Back to the host: the one step that can be gone to.
      const step = id === "host" && this.step === "checks"
        ? node.cursor_pointer().role("button").accessibility_label("Change the host").tooltip("Change the host").on_click((_e, cx) => this.goTo("host", cx))
        : node;
      return i ? [div().flex_1().h(1).mt(22).bg(t.border), step] : [step];
    }));
  }

  hostRow(t, host) {
    const from = [host.user, host.hostname].filter(Boolean).join("@") || (host.aliases.length ? `also ${host.aliases.join(", ")}` : "");
    return v_flex().flex_none().child(h_flex().id(`ma-row-${host.alias}`).flex_none().h(44).px(4).gap(12).items_center().rounded(8)
      .cursor_pointer().hover(s => s.bg(t.plateHover)).on_click((_e, cx) => this.add(host.alias, cx))
      // hc can't tell what kind of machine a name is: the plain computer.
      .child(svg(I("monitor")).size(16).text_color(t.muted))
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().text_size(14).text_color(t.foreground).child(host.alias))
        .child(div().truncate().text_size(12).text_color(t.dim).child(from ? `${from}, from your SSH config` : "From your SSH config")))
      .child(pill(t, `ma-add-${host.alias}`, "plus", "Add", (_e, cx) => this.add(host.alias, cx), { small: true })));
  }

  addedRow(t, m) {
    const connected = m.state === undefined || m.state === "connected";
    return v_flex()
      .child(h_flex().id(`ma-added-${m.name}`).h(32).px(4).gap(12).items_center()
        .child(svg(I("monitor")).size(16).text_color(t.muted))
        .child(div().flex_none().text_size(14).text_color(t.foreground).child(m.name))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(m.target ?? ""))
        .child(h_flex().gap(6).items_center().text_size(12).text_color(t.muted)
          .child(svg(I(connected ? "check" : "wifi-off")).size(16).text_color(t.muted)).child(connected ? "Added" : "Added, not reachable")))
      .when(Boolean(this.macs[m.target]), (el) => el.child(this.macCard(t, m.target)))
      .when(m.keeps_running_after_logout === false, el => el.child(this.logoutCard(t, m)));
  }

  hostStep(t) {
    const hosts = (this.hosts ?? []).filter(h => !this.isAdded(h.alias));
    return v_flex().min_h(0).gap(8)
      .child(div().text_size(13).text_color(t.muted).child("How SSH reaches it"))
      .child(Input.new(this.input).h(40).px(12).items_center().rounded(8).border_1()
        .border_color(this.inputFocused ? t.accent : t.input).bg(t.plate).text_size(14).text_color(t.foreground))
      .when(this.hosts === null, el => el.child(div().py(8).text_size(12).text_color(t.dim).child("Reading ~/.ssh/config…")))
      .when(hosts.length > 0, el => el.child(v_flex().id("ma-hosts").mt(8).max_h(230).min_h(0).flex_shrink(1).overflow_y_scroll()
        .children(hosts.map(h => this.hostRow(t, h)))))
      .when(this.added.length > 0, el => el.child(v_flex().id("ma-added").max_h(200).min_h(0).overflow_y_scroll()
        .child(div().px(4).py(6).text_size(12).text_color(t.dim).child("Already connected"))
        .children(this.added.map(m => this.addedRow(t, m)))))
      .child(pill(t, "ma-next", "arrow-right", "Next", (_e, cx) => this.add(this.typed, cx), { kind: "main", off: !this.typed.trim() }).w_full().mt(8));
  }

  checkRow(t, [id, label, icon], state) {
    const red = t.error ?? t.blocked;
    const [word, mark, color] = {
      ok: ["OK", "circle-check-filled", t.done],
      checking: ["Checking", "spinner", t.working],
      refused: ["Refused", "alert-circle-filled", red],
      missing: ["Missing", "alert-circle-filled", red],
      old: ["Too old", "alert-circle-filled", red],
      unchecked: ["Not checked yet", "circle", t.dim],
    }[state];
    const glyph = svg(I(mark)).size(16).text_color(color);
    return h_flex().id(`ma-check-${id}`).h(32).px(4).gap(12).items_center()
      .child(svg(icon).size(16).text_color(t.muted))
      .child(div().flex_1().min_w(0).text_size(14).text_color(t.foreground).child(label))
      .child(h_flex().gap(5).items_center().text_size(12).text_color(color)
        .when(state !== "unchecked", el => el.font_semibold())
        .child(state === "checking" ? glyph.spin(1600) : glyph)
        .child(word));
  }

  checksStep(t) {
    const target = this.target;
    const adding = this.state[target] === "adding";
    const why = this.why[target];
    const states = checkStates(adding ? "adding" : why ?? "ok");
    const command = why && fixCommand(why, shellArg(target));
    return v_flex().gap(4)
      .children(CHECKS.map((check, i) => this.checkRow(t, check, states[i])))
      .when(Boolean(why) && !adding, el => el.child(v_flex().id("ma-fix").mt(10).gap(10)
        .child(this.message(t, target))
        .when(command.startsWith("ssh "), c => c.child(div().text_size(12).text_color(t.muted).child("Check that this logs in without a password:")))
        .child(div().px(12).py(10).rounded(8).bg(t.plate).text_size(12).font_family("JetBrains Mono").text_color(t.foreground).child(command))
        .child(h_flex().gap(8).flex_wrap()
          .child(this.copyPill(t, `ma-copy-${target}`, command, "Copy command"))
          .child(pill(t, "ma-retry", "refresh-cw", "Retry", (_e, cx) => this.add(target, cx), { kind: "main", small: true }))
          .child(pill(t, "ma-back", "chevron-left", "Back", (_e, cx) => this.goTo("host", cx), { small: true })))));
  }

  connectedStep(t) {
    const m = this.added.find(x => x.target === this.target || x.name === this.target || x.host === this.target);
    const name = m?.name ?? this.target;
    const running = found(terminals(), name);
    const first = spaces().find(s => s.machine === name);
    return v_flex().gap(10)
      .child(div().text_size(14).font_medium().text_color(t.foreground).child(`${name} is connected`))
      .when(running.length === 0, el => el.child(div().text_size(12).text_color(t.muted).child("Nothing is running there yet.")))
      .children(running.map(g => h_flex().id(`ma-found-${g.key}`).h(32).px(4).gap(12).items_center()
        .when(Boolean(g.icon) && g.tint, el => el.child(svg(g.icon).size(20).text_color(t.foreground)))
        .when(Boolean(g.icon) && !g.tint, el => el.child(image(g.icon).size(20)))
        .child(div().flex_1().text_size(14).text_color(t.foreground).child(g.name))
        .child(div().text_size(12).text_color(t.muted).child(String(g.count)))))
      .when(Boolean(this.macs[this.target]), (el) => el.child(this.macCard(t, this.target)))
      .when(m?.keeps_running_after_logout === false, el => el.child(this.logoutCard(t, m)))
      .child(pill(t, "ma-show", first ? "layers" : "plus", first ? "Show its spaces" : "New space there", () => {
        closeOverlay(props().overlay);
        if (first) run("space.select", { id: first.id });
        else run("space.new", { machine: name });
      }, { kind: "main" }).w_full().mt(8))
      .child(pill(t, "ma-another", "plug", "Connect another", (_e, cx) => this.goTo("host", cx)).w_full());
  }

  ssh(t) {
    return v_flex().min_h(0).w_full().max_w(448).mx_auto().py(8).gap(24)
      .child(this.stepper(t))
      .child(this.step === "host" ? this.hostStep(t) : this.step === "checks" ? this.checksStep(t) : this.connectedStep(t));
  }

  render() {
    const colors = theme();
    const t = { ...colors, ...surfaces(colors) };
    const title = this.tab === "ssh" ? "Connect a machine" : this.herd?.title ?? "Add a machine";
    return v_flex().id("machine-add").track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .on_action("overlay.close", (_e, cx) => { this.dismiss(cx); cx.stop_propagation(); }).w_full().min_h(0)
      .max_h(620)
      .overflow_y_scroll().p(16).gap(10).bg(t.canvas).text_color(t.foreground)
      .child(h_flex().gap(10).items_center()
        .when(this.fromSettings, el => el.child(pill(t, "ma-settings-back", "chevron-left", this.herdOn ? "Your herd" : "Machines",
          (_e, cx) => this.dismiss(cx), { small: true })))
        .when(this.fromSettings, el => el.child(div().text_size(13).text_color(t.dim).child("/")))
        .child(div().flex_1().min_w(0).truncate().text_size(this.fromSettings ? 16 : 20).font_semibold().child(title))
        .child(div().id("ma-esc").size(32).min_w(32).rounded(16).flex().items_center().justify_center().text_color(t.dim)
          .cursor_pointer().role("button").accessibility_label("Close").tooltip("Close")
          .hover(s => s.bg(t.plateHover).text_color(t.foreground)).on_click((_e, cx) => this.dismiss(cx))
          .child(svg(I("x")).size(16))))
      .when(this.dismissing, el => el.child(div().text_size(12).text_color(t.muted).child("Closing…")))
      .when(!this.dismissing, el => el.when(this.herdOn, row => row.child(this.tabs(t)))
        .child(this.tab === "ssh" ? this.ssh(t) : this.herd.render(t)));
  }
}
