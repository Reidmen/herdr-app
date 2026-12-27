//! Pages: an overlay of `kind: "page"` is a screen in the window, not a dialog
//! on it. It fills the window, or the place of the layout node named `over`
//! (whole window where the layout shows none), hides what is under it and
//! holds the keyboard. One shows at a time; Esc leaves it for the terminal it
//! covers, and so does going to a terminal, tab or space.

use super::*;

/// How much of a page's top moves the window, as a layout's bar does.
const BAR: f32 = 46.0;

/// The commands that show a terminal, tab or space: a page over it gives way.
/// One told not to take the focus (`"focus": false`) leaves the page.
pub(super) fn goes_to_the_layout(name: &str, args: &Value) -> bool {
    let shows = matches!(
        name,
        "agent.focus" | "agent.select" | "agent.next" | "agent.prev"
            | "tab.new" | "tab.select" | "tab.next" | "tab.prev"
            | "space.new" | "space.select" | "space.next" | "space.prev"
            | "pane.split" | "pane.focus" | "pane.go" | "pane.zoom"
            | "terminal.open" | "terminal.show"
    );
    shows && args.get("focus") != Some(&Value::Bool(false))
}

impl AppWindow {
    /// The page showing, if one is.
    pub(super) fn page(&self) -> Option<&Overlay> {
        self.overlays.iter().rfind(|o| o.kind == OverlayKind::Page)
    }

    pub(super) fn leave_pages(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let ids: Vec<String> = self.overlays.iter().filter(|o| o.kind == OverlayKind::Page).map(|o| o.id.clone()).collect();
        for id in ids {
            self.remove_overlay(&id, window, cx);
        }
    }

    /// A mod that says it is a page (`overlay` in its mod.json) opens as one
    /// wherever it is opened from: older mods still ask for its dialog.
    pub(super) fn as_its_page(&self, spec: &mut Value) {
        let Some(found) = spec.get("mod").and_then(Value::as_str).and_then(|name| self.view_mod(name)) else { return };
        let own = mod_overlay(&found.dir);
        if own["kind"] == "page" {
            spec["kind"] = own["kind"].clone();
            spec["over"] = own["over"].clone();
        }
    }

    /// Whether a page hides the layout node `id`: nobody looks at a terminal under one.
    pub(super) fn under_page(&self, id: &str) -> bool {
        self.page().is_some_and(|o| match o.over.as_deref().and_then(|over| self.page_node(over)) {
            Some(node) => node.find(id).is_some() || (self.model.tab_of(id).is_some() && node.visible_blocks().iter().any(|n| matches!(n.content(), Some(Content::Context { .. })))),
            None => true,
        })
    }

    /// The node a page names, where the layout shows it.
    fn page_node(&self, id: &str) -> Option<&Node> {
        fn shown<'a>(node: &'a Node, id: &str) -> Option<&'a Node> {
            if node.hidden {
                return None;
            }
            if node.id == id {
                return Some(node);
            }
            node.children().iter().find_map(|child| shown(child, id))
        }
        shown(self.shown_chrome(), id)
    }

    /// The layout with the page showing over it. Inside the window's own frame,
    /// so its title bar and resize edges stay in reach.
    pub(super) fn with_page(&self, tree: AnyElement, height: Pixels, cx: &mut Context<Self>) -> AnyElement {
        let Some(o) = self.page() else { return tree };
        let place = o.over.as_deref().and_then(|id| self.page_node(id)).and_then(|node| {
            let bounds = self.bounds.borrow();
            let root = bounds.get(&self.shown_chrome().id)?;
            let place = bounds.get(&node.id)?;
            Some((place.origin - root.origin, place.size))
        });
        // What waits in the corner lies on no page's control: the page ends above
        // it. The open list is asked for, and may lie over it.
        let taken = self.notices_height(place.map_or(height, |(at, size)| at.y + size.height));
        let page = div()
            .id(SharedString::from(format!("ov-{}", o.id)))
            .track_focus(&o.focus)
            .debug_selector(|| "page".into())
            .key_context("Overlay")
            .absolute()
            .map(|d| match place {
                Some((at, size)) => d.left(at.x).top(at.y).w(size.width).h(size.height),
                None => d.inset_0(),
            })
            .occlude()
            .overflow_hidden()
            .bg(c("background"))
            .child(self.window_drag(div().absolute().top_0().left_0().right_0().h(settings::z(BAR)), cx))
            .child(div().size_full().pb(taken).child(div().debug_selector(|| "page-body".into()).size_full().child(self.render_slot(&o.slot, cx))))
            // What scrolls ends at a line there, as over any foot, not in the open.
            .when(taken > px(0.0), |page| page.child(div().debug_selector(|| "page-foot".into()).absolute().left_0().right_0().bottom(taken - px(1.0)).h(px(1.0)).bg(c("hairline"))));
        div().size_full().relative().flex().child(tree).child(page).into_any_element()
    }
}
