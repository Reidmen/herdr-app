//! How a dialog and a notice come in: the whole card, frame and all, moves the
//! last bit to its place while it fades in. A mod that did this itself would
//! show its frame empty first. Once for each overlay, and at once under
//! reduced motion, as `ui::dimmed`.

use crate::settings;
use gpui::prelude::*;
use gpui::{Animation, AnimationExt as _, AnyElement, Div, SharedString, Stateful, Styled};
use std::time::Duration;

/// Where a card comes from, px from its place at zoom 1, and how long it takes.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Way {
    right: f32,
    below: f32,
    ms: u64,
}

/// A dialog slides up as its ground dims.
pub const DIALOG: Way = Way { right: 0.0, below: 8.0, ms: 240 };
/// A notice slides in from the window's edge.
pub const NOTICE: Way = Way { right: 24.0, below: 0.0, ms: 220 };

impl Way {
    /// How far from its place and how clear the card is, `t` of the way.
    fn at(self, t: f32) -> (f32, f32, f32) {
        (self.right * (1.0 - t), self.below * (1.0 - t), t)
    }
}

pub fn arrive(card: Stateful<Div>, id: &str, way: Way) -> AnyElement {
    let ease = gpui_base::animation::cubic_bezier(0.2, 0.8, 0.2, 1.0);
    card.relative()
        .with_animation(SharedString::from(format!("arrive-{id}")), Animation::new(Duration::from_millis(way.ms)).with_easing(ease), move |card, t| {
            let (right, below, clear) = way.at(t);
            card.left(settings::z(right)).top(settings::z(below)).opacity(clear)
        })
        .into_any_element()
}

/// How long an alert's card takes to fold into the pill below it.
pub const FOLD: Duration = Duration::from_millis(180);

/// The way out of a card nobody is on: down into the pill, fading.
pub fn fold(card: Stateful<Div>, id: &str) -> AnyElement {
    card.relative()
        .with_animation(SharedString::from(format!("fold-{id}")), Animation::new(FOLD), |card, t| card.top(settings::z(12.0 * t)).opacity(1.0 - t))
        .into_any_element()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_card_starts_off_its_place_unseen_and_ends_on_it() {
        assert_eq!((DIALOG.ms, NOTICE.ms), (240, 220));
        assert_eq!((DIALOG.at(0.0), DIALOG.at(1.0)), ((0.0, 8.0, 0.0), (0.0, 0.0, 1.0)));
        assert_eq!((NOTICE.at(0.0), NOTICE.at(1.0)), ((24.0, 0.0, 0.0), (0.0, 0.0, 1.0)));
    }
}
