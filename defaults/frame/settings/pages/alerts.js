import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { mono } from "../ui.js";
import { playSound, run, window } from "herdr";

export const alertsPage = {
  alerts(t) {
    const sounds = this.person.sounds ?? {};
    const on = sounds.enabled !== false;
    const file = (f) => (f ? div().font_family(mono()).child(f.split(/[\\/]/).pop()) : "Herdr's sound");
    return v_flex().w_full().gap(28)
      .child(this.group(t, "Sounds", [
        this.row(
          t,
          "Play sounds",
          "When an agent you aren't looking at needs you or fails. A finished one is quiet.",
          this.toggle(t, "st-sounds", on, (_e, cx) => this.change((p) => (p.sounds = { ...(p.sounds ?? {}), enabled: !on }), cx, "sounds"), "Play sounds"),
          "sounds",
        ),
        this.row(t, "An agent needs you or failed", file(sounds.blocked), this.button(t, "st-play-blocked", "Play", () => playSound("blocked"), "secondary", "play")),
      ], "Want your own sound? Ask your agent to set sounds.blocked in settings.json to an MP3."))
      .child(this.group(t, "Notifications", [
        this.row(
          t,
          "Show notifications",
          "Choose where Herdr shows app and agent alerts.",
          this.segmented(t, "st-notifications", [
            ["in_app", "In-app", "app-window"], ["system", "System", "bell"],
          ], this.person.notifications ?? "in_app", (value, cx) => this.change((p) => {
            if (value === "in_app") delete p.notifications;
            else p.notifications = value;
          }, cx, "notifications")),
          "notifications",
        ),
        this.row(
          t,
          "Send a test notification",
          window()?.platform === "macos"
            ? "macOS may ask for permission the first time."
            : "See how a notification shows outside Herdr.",
          this.button(t, "st-test-notification", "Send", () => run("app.test_notification"), "secondary", "bell"),
        ),
      ]));
  },
};
