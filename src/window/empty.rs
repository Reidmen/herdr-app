//! The work area with no space open: what to do next, as two buttons and the
//! key for the first.

use super::*;

impl AppWindow {
    /// How much higher than its own middle the work area's empty words stand in
    /// Flat: they are in the window's middle, under the bar as over the foot.
    pub(super) fn bar_over_work(&self) -> Pixels {
        let bar = self.shown_chrome().find("tabs").filter(|bar| ui::flat() && !bar.hidden).and_then(|bar| match bar.size {
            Some(Span::Px { px, .. }) => Some(px),
            _ => None,
        });
        settings::z(bar.unwrap_or(0.0))
    }

    pub(super) fn nothing_running(&self, cx: &mut Context<Self>) -> Div {
        let key = crate::keys::listing()
            .into_iter()
            .find(|(section, _, action)| section == "global" && action == "tab.new")
            .map(|(_, key, _)| crate::keys::shortcut_label(&key));
        div()
            .flex()
            .flex_col()
            .items_start()
            .debug_selector(|| "nothing-running".to_owned())
            .gap(settings::z(16.0))
            .w(settings::z(420.0))
            .max_w_full()
            .p(settings::z(20.0))
            .child(div().text_size(settings::z(26.0)).line_height(settings::z(31.0)).font_weight(FontWeight::BOLD).text_color(c("foreground")).child("Nothing running"))
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .pt(settings::z(8.0))
                    .gap(settings::z(8.0))
                    // With no space open, a person's new tab starts one.
                    .child(ui::pill("empty-new-terminal", "plus", "New terminal").main()
                        .on_click(cx.listener(|this, _, window, cx| this.run("tab.new", Value::Null, window, cx))))
                    .child(ui::pill("empty-connect", "plug", "Connect a machine")
                        .on_click(cx.listener(|this, _, window, cx| this.run("mod.open", serde_json::json!({ "name": "machine-add" }), window, cx)))),
            )
            .when_some(key, |d, key| {
                d.child(
                    div()
                        .flex()
                        .items_center()
                        .gap(settings::z(4.0))
                        .text_size(settings::z(14.0))
                        .text_color(c("muted"))
                        .child("New terminal is")
                        .child(ui::keycap(key)),
                )
            })
    }
}
