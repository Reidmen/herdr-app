import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, spaces, props, run, theme, openOverlay, layout, agents, terminals, machines, settings, shared, window } from "herdr";
import { agentName } from "./name.js";
import { alpha, circle } from "./button.js";
import { under } from "./menu-panel.js";
import { SAYS, tick, watch } from "./esc.js";
import { STATES, elapsed, reader, stateMark } from "./reason.js";
import { Entrances, grown } from "./motion.js";

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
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

// What a header of `width` has room for, from what it can do without first: the words
// of Zoomed, the state's word, the name, the program's mark (which stands closer then,
// `tight`). The state's glyph and More always stay. widths: about how wide the words are, 0 for what isn't there.
const EDGES = 16, GAP = 8, TIGHT = 4, GLYPH = 16, MORE = 28, LEAST_NAME = 40;
export function fits(width, { mark, name, zoomed, state, word }) {
  let left = width - EDGES - MORE - GAP - (state ? GLYPH + GAP : 0) - (zoomed ? 30 + GAP : 0) - (mark ? GLYPH + GAP : 0);
  const least = Math.min(name, LEAST_NAME) + GAP;
  const says = Boolean(word) && left - (word + 5) >= least;
  if (says) left -= word + 5;
  const tells = Boolean(zoomed) && left - zoomed >= least;
  const named = left >= GLYPH + GAP;
  const close = [mark, state].filter(Boolean).length * (GLYPH + TIGHT) + (zoomed ? 30 + TIGHT : 0);
  return { word: says, zoomed: tells, name: named, tight: !named, mark: Boolean(mark) && (named || width >= EDGES + MORE + TIGHT + close) };
}
// Where the terminal's text starts: a copy of an older layout has it nearer the edge.
const startOf = (root) => Math.max(4, root?.terminal_padding?.[0] ?? 15);
// About how wide `text` is at 13 px, in the interface's font.
const wide = (text) => [...(text ?? "")].reduce((sum, c) => sum + (/[ijl.,:;'"|!()[\]\-/ ftr1]/.test(c) ? 4.8 : /[mwMWQOGD@%]/.test(c) ? 10.6 : /[A-Z]/.test(c) ? 9 : 7.6), 0);

export default class Pane extends View {
  init(_props, cx) {
    this.motion = new Entrances(cx.timer);
    // A working pane counts its turn to the second.
    cx.timer.every(1000, (cx) => { if (this.counting && window()?.visible) cx.notify(); });
    tick(this, cx);
  }

  // One round More button: split, zoom, close and the rest are in the pane menu,
  // with their icons and shortcuts, which opens under it.
  more(t, p, name) {
    return circle(t, `ph-more-${p.pane}`, "ellipsis", `More actions for ${name}`, (_e, cx) => {
      cx.stop_propagation();
      openOverlay({ mod: layout()?.terminal_menu ?? "menu", kind: "popup", ...(layout()?.terminal_menu ? { width: 260, height: 320 } : { width: 0 }), at: this.under ?? "pointer",
        props: { tab: "pane", target: { pane: p.pane, terminal: p.terminal } } });
    }, { size: 28 }).tooltip("More")
      .on_mouse_down("left", (e, cx) => { this.under = under(e); cx.stop_propagation(); });
  }

  // The pane's state in words, or how long the turn has run; null for a shell and an
  // agent that was looked at. "Stopped" for a while after the person's Esc, then Idle.
  statusWord(seen, stopped) {
    // Stopped is over by the clock alone, as a turn's time goes on by it.
    this.counting = seen.state === "working" || stopped;
    if (!seen.state || seen.state === "seen") return null;
    return seen.state === "working" && seen.since ? elapsed(Date.now() - seen.since) : stopped && seen.state === "idle" ? SAYS.stopped[1] : STATES[seen.state].word;
  }

  // Its glyph, and the word where there is room for it (`said`).
  statusMark(t, terminal, seen, stopped, word, said) {
    if (word === null) return null;
    // A state that changed brings its new glyph in where it stands.
    const move = grown(`turned-${terminal}`, this.motion?.of("state", seen.state));
    const mark = stateMark(t, seen.state, { word: said ? word : null, move });
    // Without room for its word, that is in its tooltip.
    if (!said) return div().id(`ph-state-${terminal}`).flex_none().accessibility_label(word).tooltip(word).child(mark);
    // At rest it is told in the weight of the other states, as the guide's header has it.
    return seen.state === "idle" && !stopped ? mark.font_semibold() : mark;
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
    const seen = reader(agents(), terminals(), machines(), shared("machines.link"), Date.now())(p.terminal);
    // The note over the pane says what an Esc is doing (esc.js); the header keeps the state.
    const stopped = watch(this, p.terminal, seen) === "stopped";
    // The folder and branch are named once, in the breadcrumb and the space's row.
    // A mark is never dimmed: one that isn't focused is only greyer.
    const pic = icon(p.program, 16, p.focused ? t.foreground : t.muted);
    // An agent is called what its row in the sidebar calls it.
    const tab = p.program?.agent ? spaces().flatMap(s => s.tabs).find(c => c.id === p.tab) : null;
    const name = p.program?.agent ? agentName(p, p.name, tab?.name)
      : p.name || (p.program?.shell && p.program.name) || title || p.program?.name || "terminal";
    const word = this.statusWord(seen, stopped), panesHere = `Zoomed · ${all.filter(o => o.tab === p.tab).length} panes`;
    const has = this.width === undefined ? { word: true, zoomed: true, mark: Boolean(pic), name: true, tight: false }
      : fits(this.width, { mark: Boolean(pic), name: wide(name), zoomed: p.zoomed ? wide(panesHere) : 0, state: word !== null, word: wide(word) });
    const state = this.statusMark(t, p.terminal, seen, stopped, word, has.word);
    return h_flex()
      .id(`pane-head-${pane}`)
      .size_full()
      .on_size_change((size, cx) => {
        const width = size.width / (settings()?.zoom ?? 1);
        if (width === this.width) return;
        this.width = width;
        cx.notify();
      })
      // It starts where the text under it does, More ends at the pane's edge.
      .pl(startOf(layout()))
      .pr(1)
      .pt(3)
      .gap(has.tight ? TIGHT : GAP)
      .items_center()
      .when(!background, el => el.bg(t.background))
      .text_size(12.5)
      .on_click(() => run("pane.focus", { pane }))
      .when(has.mark, (el) => el.child(div().flex_none().when(!has.name, (el) => el.id(`ph-mark-${pane}`).accessibility_label(name).tooltip(name)).child(pic)))
      .when(has.name, (el) => el.child(div().id(`ph-name-${pane}`).truncate().min_w(0).text_size(13).when(p.focused, (name) => name.font_medium())
        .text_color(p.focused ? t.foreground : t.muted).child(name)))
      .when(p.zoomed, el => el.child(h_flex().id(`ph-zoomed-${pane}`).flex_none().h(20).px(7).gap(5).items_center().rounded(6)
        .bg(alpha(t.accent, 0.14)).text_size(11).font_medium().text_color(t.accent).cursor_pointer()
        .hover(s => s.bg(alpha(t.accent, 0.22))).accessibility_label(panesHere).tooltip("Show all panes")
        .on_click((_e, cx) => { cx.stop_propagation(); run("pane.zoom", { pane }); })
        .child(svg("mods/workspace-chrome/layout-grid.svg").size(16))
        .when(has.zoomed, el => el.child(panesHere))))
      .child(div().flex_1())
      .when(Boolean(state), el => el.child(state))
      .child(this.more(t, p, name));
  }
}
