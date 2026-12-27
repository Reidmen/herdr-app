//! What a script application's tasks do across a reload and between copies.
//!
//! A mod is shown as several copies of one application and reloaded in place
//! on every save. Work started by a copy belongs to that copy, and work started
//! by a replaced build ends with it.

use crate::{HostModule, HostValue, ScriptView, ShellRuntime};
use gpui::{Entity, IntoElement as _, TestAppContext, VisualTestContext};
use std::{cell::Cell, ops::Deref as _, path::PathBuf, rc::Rc, time::Duration};

struct Empty;

impl gpui::Render for Empty {
    fn render(&mut self, _: &mut gpui::Window, _: &mut gpui::Context<Self>) -> impl gpui::IntoElement {
        gpui::Empty
    }
}

struct App {
    runtime: Rc<ShellRuntime>,
    context: VisualTestContext,
    directory: PathBuf,
    revision: Rc<Cell<u64>>,
}

impl App {
    fn new(cx: &mut TestAppContext, name: &str, source: &str) -> Self {
        cx.update(crate::init);
        let runtime = ShellRuntime::new_isolated().expect("runtime");
        let revision = Rc::new(Cell::new(0));
        let provider = revision.clone();
        runtime.set_source_revision_provider(move |_| Some(provider.get()));
        cx.update(|cx| runtime.set_global(cx));
        let directory = std::env::temp_dir().join(format!("gpui-shell-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&directory);
        std::fs::create_dir_all(&directory).expect("application directory");
        std::fs::write(directory.join("main.js"), source).expect("source");
        let window = cx.add_window(|_, _| Empty);
        let context = VisualTestContext::from_window(*window.deref(), cx);
        Self { runtime, context, directory, revision }
    }

    /// Copies of one loaded application, like one mod shown in several blocks.
    fn copies(&mut self, count: usize) -> Vec<Entity<ScriptView>> {
        let (runtime, directory) = (self.runtime.clone(), self.directory.clone());
        self.context.update(|window, cx| {
            (0..count)
                .map(|_| {
                    let view_type = runtime.load_app(&directory, "main.js").expect("load");
                    runtime.instantiate_view(&view_type, window, cx).expect("instantiate")
                })
                .collect()
        })
    }

    fn save(&mut self, view: &Entity<ScriptView>, source: &str) -> anyhow::Result<()> {
        std::fs::write(self.directory.join("main.js"), source).expect("source");
        self.revision.set(self.revision.get() + 1);
        let (runtime, directory) = (self.runtime.clone(), self.directory.clone());
        self.context
            .update(|window, cx| crate::watch::reload(&runtime, view, &directory, "main.js", window, cx))
    }

    fn settle(&mut self) {
        self.context.executor().advance_clock(Duration::from_millis(50));
        self.context.run_until_parked();
    }

    fn text(&mut self, view: &Entity<ScriptView>) -> String {
        let drawn = view.clone();
        self.context.draw(
            gpui::Point::default(),
            gpui::size(gpui::px(400.), gpui::px(300.)),
            move |_, _| drawn.into_any_element(),
        );
        self.context.update(|_, cx| {
            view.read(cx).snapshot().map(crate::RenderSnapshot::debug_tree).unwrap_or_default()
        })
    }

    fn dirty(&mut self, view: &Entity<ScriptView>) -> bool {
        view.read_with(&self.context, |view, _| view.is_dirty())
    }
}

impl Drop for App {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.directory);
    }
}

/// A promise every copy shares, settled by `fire()`, and a trace the view shows.
const SHARED: &str = r#"
globalThis.trace ??= [];
globalThis.gate ??= (() => { const g = {}; g.p = new Promise((r) => (g.r = r)); return g; })();
globalThis.fire = () => {
  const settle = globalThis.gate.r;
  globalThis.gate.p = new Promise((r) => (globalThis.gate.r = r));
  settle();
};
"#;

fn waiting_loop(build: u32) -> String {
    format!(
        "import {{ View }} from \"gpui-kit\";\n{SHARED}\n\
         export default class Probe extends View {{\n\
           init(_props, cx) {{\n\
             cx.spawn(async (cx) => {{\n\
               for (;;) {{ await globalThis.gate.p; cx.notify(); globalThis.trace.push(\"build{build}\"); }}\n\
             }});\n\
             if ({build} > 1) cx.timer.after(10, () => globalThis.fire());\n\
           }}\n\
           render() {{ return `trace:${{globalThis.trace.join(\",\")}}`; }}\n\
         }}\n"
    )
}

#[gpui::test]
fn a_replaced_builds_loop_stops_at_its_next_cx_call(cx: &mut TestAppContext) {
    let mut app = App::new(cx, "replaced-loop", &waiting_loop(1));
    let view = app.copies(1).remove(0);
    app.save(&view, &waiting_loop(2)).expect("reload");
    app.settle();

    let text = app.text(&view);
    assert!(text.contains("trace:build2"), "the new build's loop must run: {text}");
    assert!(!text.contains("build1"), "the replaced build's loop must not run on: {text}");
}

#[gpui::test]
fn a_task_redraws_the_copy_that_started_it(cx: &mut TestAppContext) {
    let source = format!(
        "import {{ View }} from \"gpui-kit\";\n{SHARED}\n\
         export default class Copy extends View {{\n\
           init(_props, cx) {{\n\
             this.number = globalThis.copies = (globalThis.copies ?? 0) + 1;\n\
             if (this.number === 1) cx.spawn(async (cx) => {{ for (;;) {{ await globalThis.gate.p; cx.notify(); }} }});\n\
             else cx.timer.after(10, () => globalThis.fire());\n\
           }}\n\
           render() {{ return `copy ${{this.number}}`; }}\n\
         }}\n"
    );
    let mut app = App::new(cx, "owner-notify", &source);
    let copies = app.copies(2);
    let (first, second) = (&copies[0], &copies[1]);
    app.text(first);
    app.text(second);
    assert!(!app.dirty(first) && !app.dirty(second));

    app.settle();

    assert!(app.dirty(first), "the copy whose task called cx.notify() must redraw");
    assert!(!app.dirty(second), "the copy that happened to wake the task must not");
}

#[gpui::test]
fn a_timer_that_stops_itself_still_redraws(cx: &mut TestAppContext) {
    let source = "import { View } from \"gpui-kit\";\n\
         export default class Clock extends View {\n\
           init(_props, cx) {\n\
             this.ticks = 0;\n\
             this.timer = cx.timer.every(10, (cx) => { this.ticks++; this.timer.cancel(); cx.notify(); });\n\
           }\n\
           render() { return `ticks:${this.ticks}`; }\n\
         }\n";
    let mut app = App::new(cx, "self-cancel", source);
    let view = app.copies(1).remove(0);
    app.text(&view);
    app.settle();
    assert!(app.dirty(&view), "cancelling its own timer must not take the handler's cx.notify() with it");
    assert!(app.text(&view).contains("ticks:1"));
}

/// A render that keeps the interpreter for `ms()` says which build it was.
fn slow_view(cx: &mut TestAppContext, name: &str) -> (App, Entity<ScriptView>, Rc<Cell<i64>>) {
    let takes = Rc::new(Cell::new(0));
    let ms = takes.clone();
    crate::export_module(HostModule::new("load").function("ms", move |_| Ok(HostValue::Number(ms.get() as f64)))).expect("module");
    let source = "import { View } from \"gpui-kit\";\n\
         import { ms } from \"load\";\n\
         export default class Slow extends View {\n\
           render() {\n\
             this.built = (this.built ?? 0) + 1;\n\
             if (ms() < 0) throw new Error(\"broken\");\n\
             const until = Date.now() + ms();\n\
             while (Date.now() < until) {}\n\
             return `built:${this.built}`;\n\
           }\n\
         }\n";
    let mut app = App::new(cx, name, source);
    let view = app.copies(1).remove(0);
    assert!(app.text(&view).contains("built:1"));
    (app, view, takes)
}

#[gpui::test]
fn a_render_cut_off_by_a_busy_machine_keeps_the_last_view_and_is_tried_again(cx: &mut TestAppContext) {
    let (mut app, view, takes) = slow_view(cx, "busy-machine");
    let error = |app: &mut App| view.read_with(&app.context, |view, _| view.build_error().map(str::to_owned));
    let refresh = |app: &mut App| app.context.update(|_, cx| view.update(cx, |view, cx| view.refresh(cx)));

    takes.set(5000);
    refresh(&mut app);
    assert!(app.text(&view).contains("built:1"), "the last good view stays");
    assert_eq!(error(&mut app), None, "and nothing covers it");

    // The machine is free again: the retry comes by itself.
    takes.set(0);
    app.context.executor().advance_clock(Duration::from_millis(150));
    app.context.run_until_parked();
    assert!(app.dirty(&view), "it is drawn again without anyone asking");
    let text = app.text(&view);
    assert!(text.contains("built:3"), "{text}");
    assert_eq!(error(&mut app), None);

    // A render that never fits is the mod's own failure, and says so.
    takes.set(60_000);
    refresh(&mut app);
    for _ in 0..10 {
        app.text(&view);
        app.context.executor().advance_clock(Duration::from_secs(2));
        app.context.run_until_parked();
    }
    let text = app.text(&view);
    assert!(text.contains("built:3"), "{text}");
    assert!(error(&mut app).is_some());
    assert!(!app.dirty(&view), "and is not tried for ever");

    // Each more news it draws for costs the window one budget, not eight.
    for _ in 0..2 {
        assert_eq!(view.read_with(&app.context, |view, _| view.room()), 1);
        refresh(&mut app);
        app.text(&view);
    }
    // One build that fits, or another script, and a busy machine is met with patience again.
    takes.set(0);
    refresh(&mut app);
    assert!(!app.text(&view).contains("built:3"));
    assert_eq!(error(&mut app), None);
    takes.set(60_000);
    refresh(&mut app);
    app.text(&view);
    assert_eq!(view.read_with(&app.context, |view, _| view.room()), 2);
    view.update(&mut app.context, |view, _| { let object = view.object().clone(); view.replace_object(object) });
    assert_eq!(view.read_with(&app.context, |view, _| view.room()), 1);
}

#[gpui::test]
fn a_render_that_throws_says_so_at_once(cx: &mut TestAppContext) {
    let (mut app, view, takes) = slow_view(cx, "throws");
    takes.set(-1);
    app.context.update(|_, cx| view.update(cx, |view, cx| view.refresh(cx)));
    assert!(app.text(&view).contains("built:1"));
    let error = view.read_with(&app.context, |view, _| view.build_error().map(str::to_owned));
    assert!(error.unwrap().contains("broken"));
}

#[gpui::test]
fn owner_this_is_the_view_during_a_reloads_init(cx: &mut TestAppContext) {
    let source = |caption: &str| {
        format!(
            "import {{ View }} from \"gpui-kit\";\n\
             export default class Owned extends View {{\n\
               init(_props, cx) {{\n\
                 cx.spawn(async () => {{}}, {{ owner: this }});\n\
                 cx.timer.every(60_000, () => {{}}, {{ owner: this }});\n\
               }}\n\
               render() {{ return \"{caption}\"; }}\n\
             }}\n"
        )
    };
    let mut app = App::new(cx, "owner-this", &source("first"));
    let view = app.copies(1).remove(0);
    app.save(&view, &source("second")).expect("{ owner: this } must name the view being reloaded");
    assert!(app.text(&view).contains("second"));
}

#[gpui::test]
fn the_first_command_after_a_reload_reaches_the_new_build(cx: &mut TestAppContext) {
    let (send, inbox) = async_channel::unbounded::<String>();
    crate::export_module(HostModule::new("inbox").async_function("next", move |_| {
        let inbox = inbox.clone();
        Ok(async move { inbox.recv().await.map(HostValue::Str).map_err(|e| crate::HostError::new(e.to_string())) })
    }))
    .expect("`inbox` is free");

    let source = |build: u32| {
        format!(
            "import {{ View }} from \"gpui-kit\";\n\
             import {{ next }} from \"inbox\";\n\
             globalThis.got ??= [];\n\
             export default class Listener extends View {{\n\
               init(_props, cx) {{\n\
                 cx.spawn(async (cx) => {{ for (;;) {{ const c = await next(); globalThis.got.push(`build{build}:${{c}}`); cx.notify(); }} }});\n\
               }}\n\
               render() {{ return `got:${{globalThis.got.join(\",\")}}`; }}\n\
             }}\n"
        )
    };
    let mut app = App::new(cx, "first-command", &source(1));
    let view = app.copies(1).remove(0);
    app.settle();
    app.save(&view, &source(2)).expect("reload");
    app.settle();

    send.send_blocking("ping".into()).expect("send");
    app.settle();

    let text = app.text(&view);
    crate::clear_exported_modules();
    assert!(text.contains("got:build2:ping"), "the first command was lost: {text}");
}
