// What the app's commands are called and drawn as, wherever they are listed:
// the palette and the list of keys. A person never reads a command's id. Both
// carry copies of shared/command-names.js.

// [command, args, group, title, keywords].
export const NAMED = [
  ["tab.new", {}, "Tab", "New tab", "tab agent new task"],
  ["mod.open", { name: "picker" }, "Tab", "Go to space or tab…", "switch jump find"],
  ["tab.rename", {}, "Tab", "Rename tab", "tab"],
  ["tab.close", {}, "Tab", "Close tab", "tab kill"],
  ["tab.next", {}, "Tab", "Next tab", "tab"],
  ["tab.prev", {}, "Tab", "Previous tab", "tab"],
  ["pane.split", { direction: "right" }, "Pane", "Split right", "vertical"],
  ["pane.split", { direction: "down" }, "Pane", "Split down", "horizontal"],
  ["pane.close", {}, "Pane", "Close pane", "kill"],
  ["pane.zoom", {}, "Pane", "Zoom pane", "maximize fullscreen"],
  ["pane.rename", {}, "Pane", "Rename pane", "name title"],
  ...["left", "right", "up", "down"].map((d) => ["pane.go", { direction: d }, "Pane", `Focus pane ${d}`, "move go"]),
  ...["left", "right", "up", "down"].map((d) => ["pane.swap", { direction: d }, "Pane", `Swap pane ${d}`, "move"]),
  ["space.new", {}, "Space", "New space", "workspace"],
  ["space.rename", {}, "Space", "Rename space", "workspace"],
  ["space.close", {}, "Space", "Close space", "workspace kill"],
  ["space.next", {}, "Space", "Next space", "workspace"],
  ["space.prev", {}, "Space", "Previous space", "workspace"],
  ["layout.switch", {}, "Layout", "Next layout", "look switch"],
  // The panel's two views, by the bar that has it: listed while that bar is on screen.
  ["sheet-tabs.changes", {}, "Layout", "Show or hide Changes", "panel git diff commit"],
  ["sheet-tabs.files", {}, "Layout", "Show or hide Files", "panel folder tree"],
  ["layout.reset", {}, "Layout", "Reset layout", "new version default restore herdr's"],
  ["layout.clone", {}, "Layout", "Duplicate layout", "clone copy customize"],
  ["mod.clone", {}, "Layout", "Duplicate mod", "clone copy customize"],
  ["terminal.open", {}, "Terminal", "New terminal", "shell"],
  ["terminal.copy", {}, "Terminal", "Copy", "clipboard"],
  ["terminal.paste", {}, "Terminal", "Paste", "clipboard"],
  ["terminal.paste_image", {}, "Terminal", "Paste image", "clipboard picture screenshot"],
  ["terminal.select_all", {}, "Terminal", "Select all", "copy everything"],
  ["terminal.select", {}, "Terminal", "Select text", "selection copy keyboard"],
  ["terminal.clear_selection", {}, "Terminal", "Clear selection", "deselect"],
  ["terminal.search", {}, "Terminal", "Search in terminal", "find scrollback"],
  ["terminal.scroll", { to: "top" }, "Terminal", "Scroll to the top", "history start"],
  ["terminal.scroll", { to: "bottom" }, "Terminal", "Scroll to the bottom", "history end live"],
  ["agent.next", {}, "Agent", "Next agent", ""],
  ["agent.prev", {}, "Agent", "Previous agent", ""],
  ["window.minimize", {}, "Window", "Minimize window", ""],
  ["window.maximize", {}, "Window", "Maximize window", "restore"],
  ["window.close", {}, "Window", "Close window", "quit"],
  ["app.settings", {}, "App", "Settings", "preferences options config look font theme sound"],
  ["app.help", {}, "App", "Keys", "keybindings shortcuts help"],
  ["app.welcome", {}, "App", "Welcome", "intro start onboarding"],
  ["app.whats_new", {}, "App", "What's new", "release changes news update"],
  ["app.feedback", {}, "App", "Send feedback", "bug report idea"],
  ["app.check_updates", {}, "App", "Check for updates", "version new"],
  ["app.download_update", {}, "App", "Download update", "version new"],
  ["app.update", {}, "App", "Restart to update", "version install"],
  ["app.update_core", {}, "App", "Update herdr-core", "version hc"],
  ["app.restart", {}, "App", "Restart Herdr", "reload"],
  ["app.test_notification", {}, "App", "Send a test notification", "alert sound"],
  ["app.reset", {}, "App", "Reset to the default screen", "escape hatch broken restore"],
  ["app.zoom_in", {}, "App", "Zoom in", "bigger font size"],
  ["app.zoom_out", {}, "App", "Zoom out", "smaller font size"],
  ["app.zoom_reset", {}, "App", "Reset zoom", "font size"],
  ["app.quit", {}, "App", "Quit Herdr", "exit"],
];

// The drawing of each command's action (mods/workspace-chrome/ names, or a whole
// path), so no row is told apart by its words alone.
const ICONS = {
  "tab.new": "app-window", "tab.select": "app-window", "mod.open": "search", "tab.rename": "pencil", "tab.close": "x",
  "tab.next": "arrow-right", "tab.prev": "arrow-left",
  "pane.split:right": "mods/pane/split-right.svg", "pane.split:down": "mods/pane/split-down.svg",
  "pane.close": "x", "pane.zoom": "mods/pane/zoom.svg", "pane.rename": "pencil",
  "pane.go:left": "arrow-left", "pane.go:right": "arrow-right", "pane.go:up": "arrow-up", "pane.go:down": "arrow-down",
  "pane.swap:left": "arrow-left-right", "pane.swap:right": "arrow-left-right", "pane.swap:up": "arrow-up-down", "pane.swap:down": "arrow-up-down",
  "space.new": "folder", "space.select": "folder", "space.rename": "pencil", "space.close": "x",
  "space.next": "chevron-right", "space.prev": "chevron-left",
  "layout.switch": "layout-dashboard", "layout.toggle": "sidebar", "layout.reset": "rotate-ccw", "layout.clone": "copy-plus", "mod.clone": "copy-plus",
  "sheet-tabs.changes": "mods/changes/changes.svg", "sheet-tabs.files": "folder",
  "terminal.open": "icons/shell.svg", "terminal.copy": "copy", "terminal.paste": "clipboard", "terminal.paste_image": "image",
  "terminal.search": "search", "terminal.select_all": "text-select", "terminal.select": "text-cursor",
  "terminal.clear_selection": "square-dashed", "terminal.scroll": "chevrons-up-down", "terminal.show": "eye",
  "agent.next": "arrow-down", "agent.prev": "arrow-up",
  "window.minimize": "mods/tabs/win-min.svg", "window.maximize": "mods/tabs/win-max.svg", "window.close": "mods/tabs/win-close.svg",
  "app.settings": "settings", "app.palette": "command", "app.help": "keyboard", "app.welcome": "hand", "app.whats_new": "sparkles",
  "app.feedback": "messages-square", "app.theme": "palette", "app.reset": "rotate-ccw",
  "app.zoom_in": "zoom-in", "app.zoom_out": "zoom-out", "app.zoom_reset": "rotate-ccw",
  "app.check_updates": "refresh-cw", "app.download_update": "download", "app.update_core": "download", "app.update": "rotate-cw",
  "app.restart": "rotate-cw", "app.test_notification": "bell", "app.quit": "log-out",
};

// A mod's own entry, or a command newer than this list, is drawn as a mod's piece.
export function commandIcon(name, args = {}) {
  const icon = ICONS[`${name}:${args.direction}`] ?? ICONS[name] ?? "puzzle";
  return icon.includes("/") ? icon : `mods/workspace-chrome/${icon}.svg`;
}

export function titleOf(name) {
  const [noun, verb] = name.split(".");
  return { group: noun.charAt(0).toUpperCase() + noun.slice(1), title: `${verb.replace(/_/g, " ")} ${noun}`.replace(/^./, (c) => c.toUpperCase()) };
}

// What a key that only types is for, and commands no list names.
const TYPES = { "\x17": "Delete the word before", "\x1bb": "Back a word", "\x1bf": "Forward a word" };
const SAID = {
  "app.palette": () => "All commands", "layout.toggle": (what) => `Show or hide ${what}`,
  "mod.open": (what) => `Open ${what}`, "layout.switch": (what) => `Layout: ${what}`, "app.theme": (what) => `Theme: ${what}`,
  "space.select": (what) => `Space ${what}`, "tab.select": (what) => `Tab ${what}`, "agent.select": (what) => `Agent ${what}`,
};

// A key's action as keys.json writes it ("tab.new", "pane.split:right",
// "send:text" or { command, args }) as a person reads it: { title, group, icon }.
export function describe(action) {
  let name = action, args = {}, value = null;
  if (action.startsWith("{")) {
    try { ({ command: name = action, args = {} } = JSON.parse(action)); } catch {}
    value = Object.values(args ?? {})[0] ?? null;
  } else if (action.includes(":")) {
    const at = action.indexOf(":");
    [name, value] = [action.slice(0, at), action.slice(at + 1)];
  }
  if (name === "send") return { title: TYPES[value] ?? `Type ${JSON.stringify(value)}`, group: "Terminal", icon: "mods/workspace-chrome/keyboard.svg" };
  const known = NAMED.find(([n, a]) => n === name && (value === null ? !Object.keys(a).length : Object.values(a)[0] === value));
  const plain = titleOf(name);
  const what = value === null ? "" : String(value).replace(/[-_]/g, " ");
  const title = known?.[3] ?? SAID[name]?.(what) ?? (what ? `${NAMED.find(([n]) => n === name)?.[3] ?? plain.title}: ${what}` : plain.title);
  return { title: title.replace(/…$/, ""), group: known?.[2] ?? plain.group, icon: commandIcon(name, { direction: args?.direction ?? value }) };
}
