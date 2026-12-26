import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, spaces, props, run, theme, home, openOverlay, layout, layoutOptions, agents, terminals, machines, shared, window } from "herdr";
import { agentName } from "./name.js";
import { pill } from "./button.js";
import { NARROW, note, tick, watch } from "./esc.js";
import { elapsed, reader, stateMark } from "./reason.js";
import { Entrances, GLYPH } from "./motion.js";

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

function folder(cwd) {
  if (!cwd) return "";
  const h = home();
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

function programInk(theme, background) {
  const rgb = [1, 3, 5].map(i => parseInt(background.slice(i, i + 2), 16));
  const linear = channel => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  const light = 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
  const black = (light + 0.05) / 0.05;
  const white = 1.05 / (light + 0.05);
  const ink = black >= white ? 0 : 255;
  const mix = weight => "#" + rgb.map(channel =>
    Math.round(channel + (ink - channel) * weight).toString(16).padStart(2, "0")
  ).join("");
  const foreground = mix(1);
  return {
    ...theme, foreground, muted: foreground, dim: mix(0.78), hover: mix(0.12),
    accent: foreground, working: foreground, blocked: foreground, done: foreground, ask: foreground, error: foreground, idle: mix(0.78),
  };
}

export default class Pane extends View {
  init(_props, cx) {
    this.motion = new Entrances(cx.timer);
    // A working pane counts its turn to the second.
    cx.timer.every(1000, (cx) => { if (this.counting && window()?.visible) cx.notify(); });
    tick(this, cx);
  }

  // One round More button: split, zoom, close and the rest are in the pane menu,
  // with their icons and shortcuts.
  more(t, p, name) {
    return div()
      .id(`ph-more-${p.pane}`)
      .size(32)
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .rounded(16)
      .text_color(layoutOptions().style === "flat" ? t.muted : t.dim)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .active((s) => s.opacity(0.7))
      .accessibility_label(`More actions for ${name}`)
      .tooltip("More")
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        openOverlay({ mod: layout()?.terminal_menu ?? "menu", kind: "popup", width: 260, height: 320,
          props: { tab: "pane", target: { pane: p.pane, terminal: p.terminal } } });
      })
      .child(svg("mods/workspace-chrome/ellipsis.svg").size(20));
  }

  // The pane's state: its glyph and word, or the ring with how long the turn has run.
  statusMark(t, terminal) {
    const seen = reader(agents(), terminals(), machines(), shared("machines.link"), Date.now())(terminal);
    this.counting = seen.state === "working";
    if (!seen.state || seen.state === "seen" || seen.state === "idle") return null;
    const word = seen.state === "working" && seen.since ? elapsed(Date.now() - seen.since) : undefined;
    const mark = stateMark(t, seen.state, word ? { word } : {});
    // A state that changed fades its new glyph and word in, where they stand.
    const entry = this.motion?.of("state", seen.state);
    if (!entry?.n) return mark;
    return div().id(`turned-${terminal}-${entry.n}`).flex_none().opacity(entry.here ? 1 : 0).transition("opacity", GLYPH).child(mark);
  }

  render() {
    const pane = props()?.pane;
    const all = panes();
    const p = all.find(p => p.pane === pane);
    if (!p) return div();
    const base = theme();
    const background = p.program_background;
    const t = background ? programInk(base, background) : base;
    // A program that sets no title leaves the terminal's address ("t16"): that isn't a name.
    const title = p.title && p.title !== p.terminal && !/^t\d+$/.test(p.title) ? p.title : null;
    const st = p.status;
    const esc = watch(this, p.terminal, st);
    // Flat names the folder and branch once, in the breadcrumb and the space's row.
    const flat = layoutOptions().style === "flat";
    // Flat never dims a mark in a header: one that isn't focused is only greyer.
    const pic = icon(p.program, 16, p.focused ? t.foreground : t.muted);
    // In Flat an agent is called what its row in the sidebar calls it.
    const tab = flat && p.program?.agent ? spaces().flatMap(s => s.tabs).find(c => c.id === p.tab) : null;
    const name = flat && p.program?.agent ? agentName(p, p.name, tab?.name)
      : p.name || ((p.program?.agent || p.program?.shell) && p.program.name) || title || p.program?.name || "terminal";
    const state = this.statusMark(t, p.terminal);
    return h_flex()
      .id(`pane-head-${pane}`)
      .size_full()
      .px(14)
      // The text under it starts 16 from the pane's edge, More ends at it.
      .when(flat, (el) => el.pl(15).pr(0))
      .gap(8)
      .items_center()
      .when(!background, el => el.bg(t.background))
      .text_size(12.5)
      .on_click(() => run("pane.focus", { pane }))
      .on_size_change(({ width }, cx) => {
        if (this.narrow === width < NARROW) return;
        this.narrow = width < NARROW;
        cx.notify();
      })
      .when(Boolean(pic), (el) => el.child(div().flex_none().opacity(p.focused || background || flat ? 1 : 0.6).child(pic)))
      .child(div().truncate().max_w(260).when(!flat, (el) => el.flex_none().font_medium()).when(flat, (el) => el.min_w(0).text_size(13.5))
        .text_color(p.focused ? t.foreground : t.muted).child(name))
      .when(p.zoomed, el => el.child(h_flex().id(`ph-zoomed-${pane}`).flex_none().h(20).px(7).gap(5).items_center().rounded(6)
        .bg(t.accent + "24").text_size(11).font_medium().text_color(t.accent).cursor_pointer()
        .hover(s => s.bg(t.accent + "38")).tooltip("Show all panes")
        .on_click((_e, cx) => { cx.stop_propagation(); run("pane.zoom", { pane }); })
        .child(svg("mods/workspace-chrome/layout-grid.svg").size(16))
        .child(`Zoomed · ${all.filter(o => o.tab === p.tab).length} panes`)))
      .child(flat ? div().flex_1()
        : div().flex_1().truncate().text_color(t.dim).child(p.branch ? `${folder(p.cwd)} · ${p.branch}` : folder(p.cwd)))
      .when(Boolean(esc), el => el.child(note(t, esc, `ph-esc-${pane}`, pill, p.terminal, this.narrow)))
      // What became of an Esc says it already: one icon for one fact.
      .when(Boolean(state) && (!esc || esc === "sent"), el => el.child(state))
      .child(this.more(t, p, name));
  }
}
