//! The work area with no space open: what to do next, as two buttons and the
//! key for the first.

use super::*;

/// The mods' pill, drawn natively: 32 high, an icon then a verb.
fn pill(id: &'static str, icon: &'static str, label: &'static str, main: bool) -> Stateful<Div> {
    let (fill, ink) = if main { (c("solid"), c("solid_foreground")) } else { (c("raised"), c("foreground")) };
    div()
        .id(id)
        .debug_selector(move || id.to_owned())
        .flex()
        .flex_none()
        .items_center()
        .h(settings::z(32.0))
        .pl(settings::z(14.0))
        .pr(settings::z(18.0))
        .gap(settings::z(8.0))
        .rounded(settings::z(16.0))
        .bg(fill)
        .text_color(ink)
        .text_size(settings::z(13.0))
        .font_weight(FontWeight::SEMIBOLD)
        .cursor_pointer()
        .hover(|s| s.opacity(0.88))
        .active(|s| s.opacity(0.7))
        .child(svg().path(icon).flex_none().size(settings::z(16.0)).text_color(ink))
        .child(label)
}

impl AppWindow {
    pub(super) fn nothing_running(&self, cx: &mut Context<Self>) -> Div {
        let key = crate::keys::listing()
            .into_iter()
            .find(|(section, _, action)| section == "global" && action == "tab.new")
            .map(|(_, key, _)| crate::keys::shortcut_label(&key));
        div()
            .flex()
            .flex_col()
            .items_start()
            .gap(settings::z(16.0))
            .max_w_full()
            .p(settings::z(16.0))
            .child(div().text_size(settings::z(28.0)).font_weight(FontWeight::BOLD).text_color(c("foreground")).child("Nothing running"))
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .gap(settings::z(8.0))
                    // With no space open, a person's new tab starts one.
                    .child(pill("empty-new-terminal", "mods/workspace-chrome/plus.svg", "New terminal", true)
                        .on_click(cx.listener(|this, _, window, cx| this.run("tab.new", Value::Null, window, cx))))
                    .child(pill("empty-connect", "mods/workspace-chrome/plug.svg", "Connect a machine", false)
                        .on_click(cx.listener(|this, _, window, cx| this.run("mod.open", serde_json::json!({ "name": "machine-add" }), window, cx)))),
            )
            .when_some(key, |d, key| {
                d.child(
                    div()
                        .flex()
                        .items_center()
                        .gap(settings::z(8.0))
                        .text_size(settings::z(13.0))
                        .text_color(c("muted"))
                        .child("New terminal is")
                        .child(div().px(settings::z(6.0)).rounded(settings::z(6.0)).border_1().border_color(c("border"))
                            .font_family(settings::get().font_family.clone()).text_size(settings::z(12.0)).child(key)),
                )
            })
    }
}
