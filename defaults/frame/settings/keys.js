// The keys a person meets first, by name: an icon, what it does, the key.
// The bindings themselves are read from keys.json.

const icons = "mods/workspace-chrome/";

export const KEY_GROUPS = [
  ["Panes", [
    ["Split right", "pane.split:right", "mods/pane/split-right.svg"],
    ["Split down", "pane.split:down", "mods/pane/split-down.svg"],
    ["Zoom", "pane.zoom", "mods/pane/zoom.svg"],
    ["Close pane", "pane.close", `${icons}x.svg`],
  ]],
  ["Find", [
    ["Jump to", "mod.open:picker", `${icons}search.svg`],
    ["All commands", "app.palette", `${icons}command.svg`],
    ["Settings", "app.settings", `${icons}settings.svg`],
  ]],
  ["Tabs", [
    ["New tab", "tab.new", `${icons}app-window.svg`],
    ["Next tab", "tab.next", `${icons}arrow-right.svg`, "ctrl-tab"],
    ["Rename tab", "tab.rename", `${icons}pencil.svg`],
    ["Close tab", "tab.close", `${icons}x.svg`],
  ]],
  ["Agents", [
    ["Next agent", "agent.next", `${icons}arrow-down.svg`],
    ["Previous agent", "agent.prev", `${icons}arrow-up.svg`],
  ]],
];

// The global key of an action: `prefer` when it is bound to it, else the first.
export function bindingOf(bound, action, prefer) {
  const found = bound.filter((k) => k.section === "global" && k.action === action);
  return (found.find((k) => k.keys === prefer) ?? found[0])?.keys ?? null;
}
