// "Clean up TT-1?" (props.cleanup = { key, folder, space, lead }): what was checked, what happens,
// what stays. Enter cleans up when every check passes, Esc cancels. Errors stay in the dialog.
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { closeOverlay, home, props, shared, theme } from "herdr";
import { cleanupChecks, statusColor } from "./lib.js";
import { cleanupFacts, removeWorktree } from "./herdr-work.js";

const short = (path) => (path?.startsWith(home()) ? `~${path.slice(home().length)}` : path ?? "");

export class Cleanup {
  init(cx) {
    this.facts = null;
    this.error = "";
    this.busy = false;
    this.handle = cx.focus_handle();
    cx.timer.after(30, () => this.handle.focus());
    cx.spawn(async (cx) => {
      try { this.facts = await cleanupFacts(props().cleanup.folder); } catch (e) { this.error = String(e?.message ?? e); }
      cx.notify();
    });
  }

  checks() { return this.facts ? cleanupChecks(this.facts) : []; }
  ready() { return Boolean(this.facts) && this.checks().every((c) => c.ok) && !this.busy; }

  go(cx) {
    if (!this.ready()) return;
    const { folder, space } = props().cleanup;
    this.busy = true;
    this.error = "";
    cx.notify();
    cx.spawn(async (cx) => {
      try { await removeWorktree(folder, this.facts.main, space?.id); closeOverlay(props().overlay); }
      catch (e) { this.error = String(e?.message ?? e); this.busy = false; cx.notify(); }
    });
  }

  render() {
    const t = theme(), c = props().cleanup, issue = shared("jira.issues")?.[c.key];
    const summary = issue?.summary ?? "";
    const line = (mark, color, text) => h_flex().gap(8).items_start().child(div().w(14).flex_none().text_color(color).child(mark)).child(div().flex_1().min_w(0).child(text));
    const section = (title) => div().pt(6).text_size(11).font_medium().text_color(t.dim).child(title);
    const button = (id, label, primary, enabled, onClick) => h_flex().id(id).h(30).px(12).items_center().rounded(6).border(1)
      .border_color(primary ? (enabled ? t.blocked : t.border) : t.border).bg(primary && enabled ? t.blocked : t.raised)
      .text_color(primary && enabled ? t.solid_foreground : enabled ? t.foreground : t.dim)
      .when(enabled, (el) => el.cursor_pointer().hover((s) => s.opacity(0.88)).on_click(onClick)).child(label);
    return v_flex().id("cleanup").size_full().p(18).gap(6).bg(t.popover).text_size(13).text_color(t.foreground)
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "enter") this.go(cx);
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.stop_propagation();
      })
      .child(h_flex().items_center().gap(8)
        .child(div().flex_1().text_size(15).font_semibold().child(`Clean up ${c.key}?`))
        .child(div().text_size(11).text_color(t.dim).child("esc")))
      .child(h_flex().gap(6).items_center().text_color(t.muted)
        .when(Boolean(issue), (el) => el.child(div().size(7).rounded(4).flex_none().bg(statusColor(issue.status))).child(issue.status))
        .when(Boolean(summary), (el) => el.child(div().min_w(0).truncate().child(`· ${summary}`))))
      .child(section("Checked"))
      .when(!this.facts && !this.error, (el) => el.child(line("…", t.dim, "Checking the worktree…")))
      .children(this.checks().map((k) => line(k.ok ? "✓" : "✗", k.ok ? t.done ?? t.accent : t.blocked, k.text)))
      .child(section("This will"))
      .child(line("•", t.dim, c.space ? `Close the space "${c.space.name}"${c.lead ? ` and its agent (${c.lead.address}, ${c.lead.status ?? "no agent"})` : ""}` : "Close nothing: the worktree has no space"))
      .child(line("•", t.dim, `Delete the folder ${short(c.folder)}`))
      .child(line("•", t.dim, `Keep the branch ${this.facts?.branch ?? ""} (locally and on GitHub)`))
      .when(Boolean(this.error), (el) => el.child(div().pt(6).text_color(t.blocked).child(this.error)))
      .child(div().flex_1())
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().text_size(11).text_color(t.dim).child(this.ready() ? "↵ clean up · esc cancel" : "esc cancel"))
        .child(button("cancel", "Cancel", false, true, () => closeOverlay(props().overlay)))
        .child(button("clean", this.busy ? "Cleaning up…" : "Clean up", true, this.ready(), (_e, cx) => this.go(cx))));
  }
}
