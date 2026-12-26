//! HERDR: what the keyboard reaches is brought into view. An element with a
//! focus outline that just got the keyboard asks for it while it is laid out,
//! and the scroll area around it answers once its children are: it scrolls just
//! far enough. Once for each time the keyboard comes, so a wheel afterwards is
//! left alone, and never for a click, which was on something in view.

use std::cell::RefCell;

use gpui::{
    AnyElement, App, Bounds, Element, ElementId, FocusHandle, GlobalElementId, InspectorElementId, IntoElement, LayoutId,
    Pixels, ScrollHandle, WeakFocusHandle, Window, WindowId,
};

use crate::scroll::reveal_delta;

thread_local! {
    /// The one with the keyboard that was brought into view, or seen there.
    static SHOWN: RefCell<Option<WeakFocusHandle>> = const { RefCell::new(None) };
    static ASKED: RefCell<Option<(WindowId, Bounds<Pixels>)>> = const { RefCell::new(None) };
}

/// Said of every element with an outline as it is laid out. `bounds` has the outline in it.
pub(crate) fn laid_out(focus: &FocusHandle, bounds: Bounds<Pixels>, window: &Window) {
    let shown = SHOWN.with_borrow(|shown| shown.as_ref().is_some_and(|shown| *shown == *focus));
    if !focus.is_focused(window) {
        if shown {
            SHOWN.take();
        }
    } else if !shown {
        SHOWN.replace(Some(focus.downgrade()));
        if window.last_input_was_keyboard() {
            ASKED.replace(Some((window.window_handle().window_id(), bounds)));
        }
    }
}

/// A scroll area that answers what asks inside it. It takes no room of its own.
pub(crate) struct Area {
    element: AnyElement,
    handle: ScrollHandle,
    across: bool,
    down: bool,
}

pub(crate) fn area(element: impl IntoElement, handle: ScrollHandle, across: bool, down: bool) -> Area {
    Area { element: element.into_any_element(), handle, across, down }
}

impl Element for Area {
    type RequestLayoutState = ();
    type PrepaintState = ();

    fn id(&self) -> Option<ElementId> { None }
    fn source_location(&self) -> Option<&'static std::panic::Location<'static>> { None }

    fn request_layout(&mut self, _: Option<&GlobalElementId>, _: Option<&InspectorElementId>, window: &mut Window, cx: &mut App) -> (LayoutId, ()) {
        (self.element.request_layout(window, cx), ())
    }

    fn prepaint(&mut self, _: Option<&GlobalElementId>, _: Option<&InspectorElementId>, _: Bounds<Pixels>, _: &mut (), window: &mut Window, cx: &mut App) {
        // What was asked outside this area isn't its to answer.
        let before = ASKED.take();
        self.element.prepaint(window, cx);
        let asked = ASKED.replace(before);
        let Some((id, wanted)) = asked else { return };
        if id != window.window_handle().window_id() {
            return;
        }
        let view = self.handle.bounds();
        let mut offset = self.handle.offset();
        if self.across {
            offset.x += reveal_delta(wanted.left(), wanted.right(), view.left(), view.right());
        }
        if self.down {
            offset.y += reveal_delta(wanted.top(), wanted.bottom(), view.top(), view.bottom());
        }
        // Never past the ends: the outline of the first row may stand out over the top.
        let most = self.handle.max_offset();
        offset.x = offset.x.clamp(-most.x, Pixels::ZERO);
        offset.y = offset.y.clamp(-most.y, Pixels::ZERO);
        if offset != self.handle.offset() {
            let handle = self.handle.clone();
            window.defer(cx, move |window, _| {
                handle.set_offset(offset);
                window.refresh();
            });
        }
    }

    fn paint(&mut self, _: Option<&GlobalElementId>, _: Option<&InspectorElementId>, _: Bounds<Pixels>, _: &mut (), _: &mut (), window: &mut Window, cx: &mut App) {
        self.element.paint(window, cx);
    }
}
