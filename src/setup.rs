//! The frame's core screens, shown instead of the main window until a core
//! that can serve this app runs:
//! - none found (core_bin.rs): install it for me (the core's own installer),
//!   or point at one;
//! - too old (or missing a method the app calls): update it (`hc update`,
//!   terminals kept);
//! - a newer generation than this app speaks: update the app.
//! Then the main window opens.

use crate::hc::{Core, Mismatch};
use crate::mods::Request;
use crate::settings::{self, color as c};
use gpui::prelude::FluentBuilder as _;
use gpui::*;
use std::path::PathBuf;
use std::sync::Arc;

const ICON: &[u8] = include_bytes!("../assets/icons/herdr-ui-icon-clean.png");
#[cfg(not(windows))]
const APP_INSTALL: &str = "curl -fsSL https://releases.herdr.dev/app/install.sh | sh";
#[cfg(windows)]
const APP_INSTALL: &str = "powershell -c \"irm https://releases.herdr.dev/app/install.ps1 | iex\"";
const LINUX_CORE_INSTALL: &str = "curl -fsSL https://releases.herdr.dev/core/install.sh | sh";
#[cfg(not(windows))]
const CORE_INSTALL: &str = LINUX_CORE_INSTALL;
#[cfg(windows)]
const CORE_INSTALL: &str = "powershell -c \"irm https://releases.herdr.dev/core/install.ps1 | iex\"";
const CORE_PLACE: &str = if cfg!(windows) { r"%LOCALAPPDATA%\Programs\herdr-core" } else { "~/.local/bin" };

/// What's missing before the main window can open.
pub enum Need {
    Install,
    Connect(String),
    Fix(Mismatch),
}

impl Need {
    pub fn connection(error: anyhow::Error) -> Self {
        match error.downcast_ref::<crate::hc::ConnectError>() {
            Some(error) => Self::Connect(error.to_string()),
            None => Self::Install,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::Need;

    #[test]
    fn unreadable_core_connections_offer_installation_instead_of_retry() {
        let error = anyhow::anyhow!("bad hello reply from core: EOF");
        assert!(matches!(Need::connection(error), Need::Install));
    }

    #[test]
    fn structured_core_errors_keep_the_recovery_hint_and_retry() {
        let message = "the core pipe cannot be accessed\n\ntry again without elevation";
        let error = anyhow::Error::new(crate::hc::ConnectError(message.into())).context("connecting");
        assert!(matches!(Need::connection(error), Need::Connect(text) if text == message));
    }
}

enum State {
    Ready,
    Busy(&'static str),
    Failed(String),
}

pub struct Setup {
    need: Need,
    state: State,
    requests: Option<async_channel::Receiver<Request>>,
    icon: Arc<Image>,
}

pub fn open(need: Need, requests: async_channel::Receiver<Request>, cx: &mut App) {
    // As the window it becomes: its place, its size and the person's look.
    settings::set(crate::window::first_look(crate::window::is_dark(cx.window_appearance())));
    let (window_bounds, display_id) = crate::place::initial(cx);
    let options = WindowOptions {
        window_bounds: Some(window_bounds),
        display_id,
        titlebar: Some(TitlebarOptions { title: Some("Herdr".into()), ..Default::default() }),
        app_id: Some("herdr-app".into()),
        ..Default::default()
    };
    let icon = Arc::new(Image::from_bytes(ImageFormat::Png, ICON.to_vec()));
    // The steps draw agent marks, which the main window would only write later.
    crate::programs::install_icons();
    cx.open_window(options, |_, cx| cx.new(|_| Setup { need, state: State::Ready, requests: Some(requests), icon }))
        .expect("cannot open the Herdr window");
    cx.activate(true);
}

impl Setup {
    /// All discovery, version probes and connection handshakes run off the UI thread.
    fn start(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.run("Connecting to herdr-core…", || Ok((None, None)), window, cx);
    }

    /// Runs `work` and reconnects off the UI thread, then applies the result once.
    fn run(&mut self, label: &'static str, work: impl FnOnce() -> Result<(Option<PathBuf>, Option<String>), String> + Send + 'static, window: &mut Window, cx: &mut Context<Self>) {
        if matches!(self.state, State::Busy(_)) { return; }
        self.state = State::Busy(label);
        cx.notify();
        cx.spawn_in(window, async move |this, cx| {
            let result = cx.background_executor().spawn(async move {
                work().map(|(bin, warning)| (connect(bin), warning))
            }).await;
            let _ = this.update_in(cx, |this, window, cx| {
                match result {
                    Ok((Ok(core), warning)) => {
                        let Some(requests) = this.requests.take() else { return; };
                        window.remove_window();
                        crate::open_main(core, requests, cx);
                        if let Some(error) = warning {
                            crate::mods::request(Request::OpenOverlay {
                                id: crate::mods::new_overlay_id(),
                                spec: serde_json::json!({
                                    "kind": "toast",
                                    "notification": {
                                        "title": "Core choice could not be saved",
                                        "body": format!("Herdr is using the selected core for this launch. {error}"),
                                        "level": "warning",
                                    }
                                }),
                            });
                        }
                        return;
                    }
                    Ok((Err(need), warning)) => {
                        this.need = need;
                        this.state = warning.map_or(State::Ready, State::Failed);
                    }
                    Err(error) => this.state = State::Failed(error),
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn install(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.run("Installing herdr-core…", || crate::core_bin::install().map(|bin| (Some(bin), None)), window, cx);
    }

    fn update(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.run("Updating herdr-core… your terminals keep running.", || crate::core_bin::update().map(|_| (None, None)), window, cx);
    }

    fn choose(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if matches!(self.state, State::Busy(_)) { return; }
        self.state = State::Busy("Choosing herdr-core…");
        cx.notify();
        let paths = cx.prompt_for_paths(PathPromptOptions { files: true, directories: false, multiple: false, prompt: Some("Use this herdr-core".into()) });
        cx.spawn_in(window, async move |this, cx| {
            let paths = paths.await;
            let _ = this.update_in(cx, |this, window, cx| {
                this.state = State::Ready;
                cx.notify();
                let Ok(Ok(Some(paths))) = paths else { return; };
                let Some(bin) = paths.into_iter().next() else { return; };
                this.run("Checking herdr-core…", move || choose_core(bin).map(|(bin, warning)| (Some(bin), warning)), window, cx);
            });
        })
        .detach();
    }

    fn use_windows(&mut self, cx: &mut Context<Self>) {
        if let Err(e) = settings::clear_wsl() {
            self.state = State::Failed(format!("Cannot save settings: {e}"));
            cx.notify();
            return;
        }
        if !crate::update::relaunch() {
            self.state = State::Failed("Cannot restart Herdr. Close and reopen it to continue without WSL.".into());
            cx.notify();
            return;
        }
        cx.quit();
    }

    /// Title, what's going on, and the line under the buttons (on a first run,
    /// what the main button does, told on hover).
    fn words(&self) -> (String, String, String) {
        let wsl = crate::wsl::active();
        let (place, installer) = if wsl.is_some() { ("~/.local/bin", LINUX_CORE_INSTALL) } else { (CORE_PLACE, CORE_INSTALL) };
        match &self.need {
            Need::Install => (
                match wsl {
                    Some(d) => format!("Herdr needs herdr-core in {d}"),
                    None => "Herdr needs herdr-core".into(),
                },
                match wsl {
                    Some(d) => format!("herdr-core runs your terminals and agents, and keeps them alive when this window closes. Herdr couldn't find it in WSL ({d})."),
                    None => "herdr-core runs your terminals and agents, and keeps them alive when this window closes. Herdr couldn't find it on this computer.".into(),
                },
                format!("Puts it in {place} (with hc), like its own installer: {installer}"),
            ),
            Need::Connect(error) => (
                wsl.map_or_else(|| "Herdr can't connect to herdr-core".into(), |d| format!("Herdr can't reach WSL ({d}) or its herdr-core")),
                error.clone(),
                "Once you've resolved this, try again.".into(),
            ),
            Need::Fix(Mismatch::TooOld { have, need }) => (
                "Herdr needs a newer herdr-core".into(),
                format!("Yours is {have}; this Herdr needs {need} or newer. Updating keeps your terminals running."),
                "Or update it yourself: hc update".into(),
            ),
            Need::Fix(Mismatch::Missing(methods)) => (
                "Herdr needs a newer herdr-core".into(),
                format!("Your herdr-core can't do everything this Herdr needs ({}). Updating keeps your terminals running.", methods.join(", ")),
                "Or update it yourself: hc update".into(),
            ),
            Need::Fix(Mismatch::Newer { generation }) => (
                "This Herdr is older than your herdr-core".into(),
                format!("Your herdr-core speaks a newer protocol (generation {generation}) than this Herdr understands. Update Herdr; your terminals keep running."),
                format!("Update Herdr: {APP_INSTALL}"),
            ),
        }
    }
}

/// Blocking setup work, shared by retry, install, update and file selection.
fn connect(bin: Option<PathBuf>) -> Result<Arc<Core>, Need> {
    if let Some(bin) = bin {
        crate::core_bin::use_core(bin);
    } else if crate::wsl::active().is_some() {
        let configured = settings::load_connection_choices().ok().and_then(|p| p.core);
        let bin = crate::core_bin::find(configured.as_deref())
            .map_err(Need::Connect)?.ok_or(Need::Install)?;
        crate::core_bin::use_core(bin);
    }
    let core = Core::connect().map_err(Need::connection)?;
    crate::hc::check(&core.hello).map_err(Need::Fix)?;
    Ok(core)
}

fn choose_core(bin: PathBuf) -> Result<(PathBuf, Option<String>), String> {
    let bin = PathBuf::from(crate::wsl::linux_path_if_active(&bin)?);
    let version = if crate::wsl::active().is_some() {
        crate::wsl::version(&bin)?
    } else {
        crate::core_bin::version(&bin)
    };
    if version.is_none() {
        return Err(format!("{} isn't herdr-core (it should answer `--version` with `hc …`)", bin.display()));
    }
    let warning = settings::remember_core(&bin.to_string_lossy()).err().map(|e| format!("Cannot save settings: {e}"));
    Ok((bin, warning))
}

/// An action of these screens, which aren't zoomed.
fn button(id: &'static str, icon: &'static str, label: &'static str, primary: bool) -> crate::ui::Pill {
    let pill = crate::ui::pill(id, icon, label).unzoomed();
    if primary { pill.main() } else { pill }
}

/// The first run as the guide draws it, in px: the corner of a step's tile, the
/// glyph alone in one, between the parts, and between two buttons.
const TILE_CORNER: f32 = 18.0;
const TILE_GLYPH: f32 = 30.0;
const PART_GAP: f32 = 20.0;
const BUTTON_GAP: f32 = 8.0;

/// A picture of one step and its two words.
fn step(id: &'static str, picture: Div, first: &'static str, then: &'static str) -> Div {
    div()
        .debug_selector(move || id.to_owned())
        .flex_1()
        .min_w_0()
        .flex()
        .flex_col()
        .child(picture.h(px(84.0)).flex().items_center().justify_center().rounded(px(TILE_CORNER)).bg(c("raised")))
        .child(div().mt(px(12.0)).text_size(px(16.0)).line_height(px(21.6)).font_weight(FontWeight::SEMIBOLD).child(first))
        .child(div().mt(px(1.0)).text_size(px(14.0)).line_height(px(16.0)).text_color(c("muted")).child(then))
}

/// The three steps of a first run: install the core, open a terminal, watch agents.
fn first_run_steps() -> Div {
    let glyph = |path: &'static str, size: f32, color: &'static str| svg().path(path).flex_none().size(px(size)).text_color(c(color));
    // A mark with a small picture on a disc of the tile's ground, over its lower right corner.
    let badged = |mark: AnyElement, size: f32, out: f32, badge: Svg| {
        div().relative().size(px(size)).flex_none().child(mark)
            .child(div().absolute().right(px(-out)).bottom(px(-out)).size(px(18.0)).rounded_full().bg(c("raised")).flex().items_center().justify_center().child(badge))
    };
    let agent = |path: &'static str| img(path).size(px(24.0)).flex_none().into_any_element();
    div()
        .flex()
        .gap(px(14.0))
        .child(step(
            "step-install",
            div().child(badged(
                glyph("mods/workspace-chrome/monitor.svg", TILE_GLYPH, "foreground").into_any_element(),
                TILE_GLYPH,
                3.0,
                glyph("mods/workspace-chrome/download.svg", 16.0, "accent"),
            )),
            "Install",
            "herdr-core",
        ))
        .child(step("step-open", div().child(glyph("icons/shell.svg", TILE_GLYPH, "foreground")), "Open", "a terminal"))
        .child(step(
            "step-watch",
            div()
                .gap(px(19.0))
                .child(badged(agent("icons/claude.svg"), 24.0, 7.0, glyph("mods/workspace-chrome/shield-filled.svg", 16.0, "blocked")))
                .child(badged(glyph("icons/codex.svg", 24.0, "foreground").into_any_element(), 24.0, 7.0, glyph("mods/workspace-chrome/circle-check-filled.svg", 16.0, "done"))),
            "Watch",
            "your agents",
        ))
}

/// What a button does, on hover.
struct About(SharedString);

impl Render for About {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        div()
            .max_w(px(420.0))
            .px(px(10.0))
            .py(px(7.0))
            .rounded(px(8.0))
            .border_1()
            .border_color(c("border"))
            .bg(c("popover"))
            .font_family(settings::get().ui_font_family.clone())
            .text_size(px(12.0))
            .line_height(px(18.0))
            .text_color(c("foreground"))
            .child(self.0.clone())
    }
}

/// Below this the window is all the screen's.
const SIDEBAR_FROM: f32 = 720.0;

/// The sidebar the main window opens with, before there is anything in it.
fn empty_sidebar() -> Div {
    let glyph = |name: &str, size: f32| svg().path(format!("mods/workspace-chrome/{name}.svg")).flex_none().size(px(size)).text_color(c("muted"));
    let round = |name: &str| div().size(px(32.0)).flex().flex_none().items_center().justify_center().child(glyph(name, 20.0));
    div()
        .debug_selector(|| "first-sidebar".to_owned())
        .flex_none()
        .w(px(290.0))
        .h_full()
        .border_r_1()
        .border_color(c("hairline"))
        .text_color(c("muted"))
        .child(div().h(px(45.0)).pl(px(22.0)).pr(px(12.0)).flex().items_center()
            .child(glyph("search", 16.0))
            .child(div().flex_1().pl(px(12.0)).text_size(px(13.5)).child("Search"))
            .child(round("ellipsis"))
            .child(round("plus")))
        .child(div().px(px(20.0)).pt(px(10.0)).text_size(px(13.0)).child("No machines yet"))
}

impl Render for Setup {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let busy = matches!(self.state, State::Busy(_));
        let (title, body, foot) = self.words();
        let wsl = crate::wsl::active().is_some();
        let actions = match &self.need {
            Need::Install => div()
                .flex()
                .gap(px(BUTTON_GAP))
                .child(div().id("install-about").tooltip({
                    let about = SharedString::from(foot.clone());
                    move |_, cx| cx.new(|_| About(about.clone())).into()
                }).child(button("install", "download", "Install it for me", true).off(busy).on_click(cx.listener(|this, _, w, cx| this.install(w, cx)))))
                .child(button("choose", "check", "I have it…", false).off(busy).on_click(cx.listener(|this, _, w, cx| this.choose(w, cx))))
                .when(wsl, |d| d.child(button("use-windows", "arrow-right", "Continue without WSL", false).off(busy).on_click(cx.listener(|this, _, _, cx| this.use_windows(cx))))),
            Need::Connect(_) => div()
                .flex()
                .gap(px(BUTTON_GAP))
                .child(button("retry", "refresh-cw", "Retry", true).off(busy).on_click(cx.listener(|this, _, w, cx| this.start(w, cx))))
                .when(wsl, |d| d.child(button("use-windows", "arrow-right", "Continue without WSL", false).off(busy).on_click(cx.listener(|this, _, _, cx| this.use_windows(cx))))),
            Need::Fix(Mismatch::Newer { .. }) => div()
                .flex()
                .gap(px(BUTTON_GAP))
                .child(button("quit", "x", "Quit", false).on_click(cx.listener(|_, _, _, cx| cx.quit())))
                .when(wsl, |d| d.child(button("use-windows", "arrow-right", "Continue without WSL", false).on_click(cx.listener(|this, _, _, cx| this.use_windows(cx))))),
            Need::Fix(_) => div()
                .flex()
                .gap(px(BUTTON_GAP))
                .child(button("update", "download", "Update herdr-core", true).off(busy).on_click(cx.listener(|this, _, w, cx| this.update(w, cx))))
                .when(wsl, |d| d.child(button("use-windows", "arrow-right", "Continue without WSL", false).off(busy).on_click(cx.listener(|this, _, _, cx| this.use_windows(cx))))),
        };
        let first_run = matches!(self.need, Need::Install);
        let header = if first_run {
            div().debug_selector(|| "first-title".to_owned()).text_size(px(26.0)).line_height(px(31.2)).font_weight(FontWeight::BOLD).child(title)
        } else {
            div()
                .flex()
                .items_center()
                .gap(px(14.0))
                .child(img(self.icon.clone()).w(px(48.0)).h(px(48.0)).flex_shrink_0())
                // Constrain the title to the space beside the icon so long
                // WSL distro names wrap instead of widening the whole row.
                .child(div().flex_1().min_w_0().text_size(px(22.0)).font_weight(FontWeight::BOLD).child(title))
        };
        div()
            .size_full()
            .flex()
            .bg(c("background"))
            .text_color(c("foreground"))
            .font_family(settings::get().ui_font_family.clone())
            .when(window.viewport_size().width >= px(SIDEBAR_FROM), |d| d.child(empty_sidebar()))
            .child(div().flex_1().min_w_0().h_full().flex().items_center().justify_center().child(
                div()
                    .w(px(if first_run { 380.0 } else { 520.0 }))
                    .max_w_full()
                    .flex()
                    .flex_col()
                    .gap(px(if first_run { PART_GAP } else { 18.0 }))
                    .child(header)
                    // The first run shows its steps; a problem says what it is.
                    .child(if first_run { first_run_steps() } else {
                        div().text_size(px(14.0)).line_height(px(21.0)).text_color(c("muted")).child(body)
                    })
                    .child(actions.flex_wrap().pt(px(if first_run { 9.8 } else { 8.0 })))
                    .when(!first_run, |d| d.child(div().text_size(px(12.0)).line_height(px(18.0)).text_color(c("dim")).child(foot)))
                    // Nothing to tell takes no room.
                    .children(match &self.state {
                        State::Ready => None,
                        State::Busy(what) => Some(div().text_size(px(13.0)).text_color(c("accent")).child(*what)),
                        State::Failed(e) => {
                            let red = if settings::theme().contains_key("error") { "error" } else { "blocked" };
                            Some(div().text_size(px(13.0)).text_color(c(red)).child(e.clone()))
                        }
                    }),
            ))
    }
}

#[cfg(test)]
mod view_tests {
    use super::{ICON, Need, Setup, State};
    use gpui::{Image, ImageFormat, TestAppContext};
    use std::sync::Arc;

    #[test]
    fn a_shipped_theme_shows_before_the_main_window_wrote_its_file() {
        let before = crate::settings::get();
        for (theme, ground) in [("onyx", "#0a0a0a"), ("chalk", "#fcfcfc")] {
            crate::settings::set(crate::settings::Settings { theme: theme.into(), ..(*before).clone() });
            assert_eq!(crate::settings::theme()["background"], ground, "{theme}");
        }
        crate::settings::set((*before).clone());
    }

    #[gpui::test]
    fn the_first_run_pictures_its_three_steps_and_offers_both_ways_in(cx: &mut TestAppContext) {
        let icon = Arc::new(Image::from_bytes(ImageFormat::Png, ICON.to_vec()));
        let (_, cx) = cx.add_window_view(|_, _| Setup { need: Need::Install, state: State::Ready, requests: None, icon });
        cx.run_until_parked();
        cx.simulate_resize(gpui::size(gpui::px(1280.0), gpui::px(820.0)));
        cx.run_until_parked();
        for part in ["first-sidebar", "step-install", "step-open", "step-watch", "install", "choose"] {
            assert!(cx.debug_bounds(part).is_some(), "{part}");
        }
        // Where the guide has them in its window of 1098 x 627 (target-geometry.txt, F01 Install).
        cx.simulate_resize(gpui::size(gpui::px(1098.0), gpui::px(627.0)));
        cx.run_until_parked();
        let at = |cx: &mut gpui::VisualTestContext, part: &'static str| { let b = cx.debug_bounds(part).unwrap(); [b.origin.x, b.origin.y, b.size.width, b.size.height].map(f32::from) };
        for (part, guide) in [("first-title", [504.0, 189.2, 380.0, 31.2]), ("step-install", [504.0, 240.4, 117.3, 134.6]), ("step-open", [635.3, 240.4, 117.3, 134.6]), ("step-watch", [766.7, 240.4, 117.3, 134.6]), ("install", [504.0, 404.8, 0.0, 32.0])] {
            let drawn = at(cx, part);
            for (i, (drawn, guide)) in drawn.into_iter().zip(guide).enumerate() {
                assert!(guide == 0.0 || (drawn - guide).abs() <= 1.0, "{part} {i}: {drawn}, the guide has {guide}");
            }
        }
        assert_eq!(at(cx, "choose")[0] - at(cx, "install")[0] - at(cx, "install")[2], 8.0);
        assert_eq!((super::TILE_CORNER, super::TILE_GLYPH), (18.0, 30.0));
        // A window too narrow for both keeps the steps.
        cx.simulate_resize(gpui::size(gpui::px(500.0), gpui::px(500.0)));
        cx.run_until_parked();
        assert!(cx.debug_bounds("first-sidebar").is_none());
        assert!(cx.debug_bounds("install").unwrap().right() <= gpui::px(500.0));
        assert!(cx.debug_bounds("retry").is_none());
    }
}
