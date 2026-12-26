//! Files on their way to the terminal's machine, and the card over the bottom
//! of its pane that says how it goes: what is sent, where to, and the result.
//!
//! While it goes: how long it has taken, and how much is sent in all. No percentage: the core answers `terminal.put` (and `hc put`) once, when the
//! file is there. The pieces a transfer is made of (`terminal.put_chunk`) are
//! between cores only and name a terminal on the core they reach, so no client
//! can count them (`hc schema`).

use super::pasted::Pasted;
use crate::settings::{color, z};
use crate::ui;
use gpui::prelude::*;
use gpui::{AnyElement, App, ClickEvent, FontWeight, ObjectFit, Pixels, RenderImage, Window, div, img, svg, white};
use std::path::{Path, PathBuf};
use std::sync::Arc;

/// Why a file didn't get there; None: the machine didn't answer.
pub(super) type Failure = (PathBuf, Option<String>);

pub(super) enum State {
    Sending,
    Attached,
    Failed(Vec<Failure>),
}

pub(super) struct Upload {
    pub(super) id: u64,
    pub(super) machine: String,
    /// How many files.
    pub(super) count: usize,
    /// Their size in all, once it is read (`size`).
    pub(super) bytes: Option<u64>,
    pub(super) since: std::time::Instant,
    /// The file made for this send (a pasted image): it lives as long as this.
    pub(super) copy: Option<Arc<Pasted>>,
    pub(super) preview: Option<Arc<RenderImage>>,
    pub(super) state: State,
    /// A quick send shows only its result.
    pub(super) shown: bool,
}

const WIDTH: f32 = 340.0;
const HEIGHT: f32 = 70.0;
const MARGIN: [f32; 3] = [10.0, 16.0, 16.0];
const THUMB: f32 = 48.0;
const BADGE: f32 = 22.0;
const LINE: f32 = 18.0;
/// How many files are named with their reason.
const NAMED: usize = 4;

impl Upload {
    /// The words of the card: its title, then its lines.
    pub(super) fn words(&self) -> (&'static str, Vec<String>) {
        let files = |n: usize| if n == 1 { self.machine.clone() } else { format!("{} \u{b7} {n} files", self.machine) };
        match &self.state {
            State::Sending => {
                let time = crate::pane_note::elapsed(self.since.elapsed().as_millis() as u64);
                let parts = [Some(files(self.count)), self.bytes.map(amount), Some(time)];
                ("Attaching", vec![parts.into_iter().flatten().collect::<Vec<_>>().join(" \u{b7} ")])
            }
            State::Attached => ("Attached", vec![files(self.count)]),
            State::Failed(failed) => ("Not attached", self.reasons(failed)),
        }
    }

    /// One reason for each file that has its own.
    fn reasons(&self, failed: &[Failure]) -> Vec<String> {
        let why = |(_, why): &Failure| match why {
            None => format!("{} did not answer", self.machine),
            // The core's own words name its method ("at most 8 MB per put").
            Some(why) => match why.split_once(" MB").and_then(|(before, _)| before.rsplit(|c: char| !c.is_ascii_digit()).next()) {
                Some(most) if !most.is_empty() && why.contains("at most") => format!("Too large, {most} MB at most"),
                _ => why.clone(),
            },
        };
        match failed {
            [one] => vec![why(one)],
            many if many.iter().all(|f| f.1 == many[0].1) => vec![format!("{} files: {}", many.len(), why(&many[0]))],
            many => {
                let mut lines: Vec<String> = many.iter().take(NAMED).map(|f| format!("{}: {}", file_name(&f.0), why(f))).collect();
                if many.len() > NAMED {
                    lines.push(format!("{} more", many.len() - NAMED));
                }
                lines
            }
        }
    }

    /// The card's height with the space around it.
    pub(super) fn height(&self) -> Pixels {
        z(MARGIN[0] + HEIGHT + MARGIN[2] + LINE * (self.words().1.len() - 1) as f32)
    }

    pub(super) fn render(&self, on_retry: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static, on_hide: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static) -> AnyElement {
        let icon = |name: &str| svg().path(format!("mods/workspace-chrome/{name}.svg")).flex_none();
        let danger = if crate::settings::theme().contains_key("error") { "error" } else { "blocked" };
        let failed = matches!(self.state, State::Failed(_));
        let (title, lines) = self.words();
        let round = z(12.0);
        let thumb = div()
            .relative()
            .flex_none()
            .size(z(THUMB))
            .rounded(round)
            .bg(color("raised"))
            .flex()
            .items_center()
            .justify_center()
            .child(match &self.preview {
                Some(image) => img(image.clone()).size_full().object_fit(ObjectFit::Cover).rounded(round).into_any_element(),
                None => icon("file-text").size(z(20.0)).text_color(color("muted")).into_any_element(),
            })
            .when(!matches!(self.state, State::Attached), |d| d.child(div().absolute().inset_0().rounded(round).bg(gpui::black().opacity(0.5))))
            .children(match self.state {
                State::Sending => Some(div().absolute().inset_0().flex().items_center().justify_center()
                    .child(ui::spinning(icon("spinner").size(z(30.0)).text_color(white())))),
                State::Attached | State::Failed(_) => {
                    let (name, tint) = if failed { ("alert-circle-filled", danger) } else { ("circle-check-filled", "done") };
                    // Two around the glyph, and six out of the picture's corner.
                    Some(div().absolute().right(z(-8.0)).bottom(z(-8.0)).size(z(BADGE + 4.0)).rounded_full().bg(color("float"))
                        .flex().items_center().justify_center()
                        .child(icon(name).size(z(BADGE)).text_color(color(tint))))
                }
            });
        let line = |text: String| div().h(z(LINE)).line_height(z(LINE)).min_w_0().truncate().child(text);
        // As on a machine's notice: what covers a terminal can be put away.
        let hide = div().id("hide-attach").debug_selector(|| "hide-attach".to_owned()).absolute().right(z(-6.0)).top(z(-8.0)).size(z(20.0)).rounded_full()
            .bg(color("popover")).border_1().border_color(color("border")).flex().items_center().justify_center().cursor_pointer()
            .active(|s| s.opacity(0.7)).child(icon("x").size(z(14.0)).text_color(color("muted")))
            .role(gpui::Role::Button).aria_label("Hide this notice").on_click(on_hide);
        let card = div()
            .relative()
            .debug_selector(|| "upload".to_owned())
            .w_full()
            .max_w(z(WIDTH))
            .min_h(z(HEIGHT))
            .px(z(13.0))
            .py(z(9.0))
            .gap(z(14.0))
            .flex()
            .items_center()
            .rounded(z(18.0))
            .border_1()
            .border_color(if failed { color(danger).opacity(0.32) } else { color("border") })
            .bg(color("popover"))
            .text_size(z(13.0))
            .text_color(color("muted"))
            .child(thumb)
            .child(div().flex_1().min_w_0().flex().flex_col()
                .child(div().h(z(20.0)).line_height(z(20.0)).text_size(z(14.0)).font_weight(FontWeight::SEMIBOLD).text_color(color("foreground")).truncate().child(title))
                .children(lines.into_iter().map(|text| {
                    if failed {
                        line(text)
                    } else {
                        div().flex().items_center().gap(z(6.0)).min_w_0().child(icon("monitor").size(z(16.0)).text_color(color("muted"))).child(line(text))
                    }
                })))
            // The terminal keeps the keyboard: Tab is its program's.
            .when(failed, |d| d.child(ui::pill("retry-attach", "refresh-cw", "Retry").small().passive().on_click(on_retry)).child(hide));
        div().w_full().flex_none().pt(z(MARGIN[0])).px(z(MARGIN[1])).pb(z(MARGIN[2])).child(card).into_any_element()
    }
}

pub(super) fn file_name(path: &Path) -> String {
    path.file_name().unwrap_or(path.as_os_str()).to_string_lossy().into_owned()
}

/// What some files weigh together; None when one can't be read.
pub(super) fn size(paths: &[PathBuf]) -> Option<u64> {
    paths.iter().map(|path| std::fs::metadata(path).ok().map(|m| m.len())).sum()
}

/// "340 KB", "4.2 MB".
fn amount(bytes: u64) -> String {
    let kb = bytes as f64 / 1024.0;
    if kb < 999.5 { format!("{} KB", kb.ceil()) } else { format!("{:.1} MB", kb / 1024.0) }
}

/// A small picture of the first image among some files, square, for the card.
/// Decodes it: not for the UI thread.
pub(super) fn preview(paths: &[PathBuf]) -> Option<Arc<RenderImage>> {
    // More than a core takes: one that is too large shows its picture too.
    const MOST: u64 = 32 * 1024 * 1024;
    // Sharp at twice the size and a zoom of 1.5.
    const SIDE: u32 = (THUMB as u32) * 3;
    paths.iter().find_map(|path| {
        if !std::fs::metadata(path).is_ok_and(|m| m.is_file() && m.len() <= MOST) {
            return None;
        }
        let image = image::load_from_memory(&std::fs::read(path).ok()?).ok()?;
        let mut small = image.resize_to_fill(SIDE, SIDE, image::imageops::FilterType::Triangle).into_rgba8();
        // GPUI's images are BGRA.
        small.pixels_mut().for_each(|p| p.0.swap(0, 2));
        Some(Arc::new(RenderImage::new(smallvec::smallvec![image::Frame::new(small)])))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn upload(state: State, count: usize) -> Upload {
        Upload { id: 1, machine: "vps".into(), count, bytes: None, since: std::time::Instant::now(), copy: None, preview: None, state, shown: true }
    }

    #[test]
    fn the_card_says_the_result_and_where_or_why() {
        assert_eq!(upload(State::Sending, 1).words(), ("Attaching", vec!["vps \u{b7} 0:00".into()]));
        assert_eq!(upload(State::Attached, 3).words(), ("Attached", vec!["vps \u{b7} 3 files".into()]));
        assert_eq!(upload(State::Failed(vec![("/w/a.png".into(), None)]), 1).words(), ("Not attached", vec!["vps did not answer".into()]));
    }

    #[test]
    fn a_slow_send_says_how_long_and_how_much_and_nothing_of_how_far() {
        let mut slow = upload(State::Sending, 2);
        slow.since -= std::time::Duration::from_secs(72);
        slow.bytes = Some(4_404_020);
        assert_eq!(slow.words().1, ["vps \u{b7} 2 files \u{b7} 4.2 MB \u{b7} 1:12"]);
        // Only while it goes.
        slow.state = State::Attached;
        assert_eq!(slow.words().1, ["vps \u{b7} 2 files"]);
        assert_eq!([1, 340 * 1024, 1024 * 1024].map(amount), ["1 KB", "340 KB", "1.0 MB"]);
        assert_eq!(size(&["/nowhere/a".into()]), None);
    }

    #[test]
    fn each_file_that_failed_has_its_own_reason() {
        let failed = |list: &[(&str, Option<&str>)]| upload(State::Failed(list.iter().map(|(p, w)| (p.into(), w.map(str::to_owned))).collect()), list.len());
        assert_eq!(failed(&[("/w/a.png", None), ("/w/b.png", None)]).words().1, ["2 files: vps did not answer"]);
        let mixed = failed(&[("/w/a.png", Some("at most 8 MB per put")), ("/w/b.png", None)]);
        assert_eq!(failed(&[("/w/a.png", Some("too big to send to vps (16 MB at most)"))]).words().1, ["Too large, 16 MB at most"]);
        assert_eq!(failed(&[("/w/a.png", Some("disk full, 0 MB left"))]).words().1, ["disk full, 0 MB left"]);
        assert_eq!(mixed.words().1, ["a.png: Too large, 8 MB at most", "b.png: vps did not answer"]);
        assert_eq!(mixed.height() - failed(&[("/w/a.png", None)]).height(), z(LINE));
        let names: Vec<String> = (0..7).map(|n| format!("/w/{n}")).collect();
        let many: Vec<(&str, Option<&str>)> = names.iter().enumerate().map(|(i, n)| (n.as_str(), (i == 0).then_some("no"))).collect();
        assert_eq!(failed(&many).words().1.last().unwrap(), "3 more");
    }

    #[test]
    fn a_picture_previews_as_a_small_square_and_another_file_as_none() {
        let folder = crate::test_tmp().join(format!("herdr-preview-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let (wide, notes) = (folder.join("wide.png"), folder.join("notes.txt"));
        image::RgbaImage::from_pixel(400, 100, image::Rgba([255, 0, 0, 255])).save(&wide).unwrap();
        std::fs::write(&notes, "text").unwrap();
        assert!(preview(std::slice::from_ref(&notes)).is_none());
        let shown = preview(&[notes, wide]).unwrap();
        assert_eq!((shown.size(0).width.0, shown.size(0).height.0), (144, 144));
        assert_eq!(&shown.as_bytes(0).unwrap()[..4], [0, 0, 255, 255], "red, as GPUI keeps it");
        std::fs::remove_dir_all(folder).unwrap();
    }
}
