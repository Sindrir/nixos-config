// Ctrl+Shift+J (props.switcher): inbox first, then my issues; type to filter (a TT search when nothing
// local matches), ↑/↓, Enter = go to the agent, resume, or open the issue to start, Tab = open in the dialog, Esc = close.
import { div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { closeOverlay, exec, openOverlay, props, run, shared, theme } from "herdr";
import { INBOX, direction, mainAction, searchJql, statusColor } from "./lib.js";
import { jira } from "./jira.js";
import { resume, work, worktreeFor } from "./herdr-work.js";

const DIALOG = { mod: "jira", kind: "dialog", width: 1400, height: 0.85 };

export class Switcher {
  init(cx) {
    this.at = 0;
    this.remote = [];
    this.searches = 0;
    this.input = InputState.new({ placeholder: "Issue key or words…" });
    this.input.on("change", (_e, cx) => { this.at = 0; this.search(cx); cx.notify(); });
    cx.timer.after(50, () => this.input.focus());
  }

  local() {
    const inbox = (shared("jira.inbox")?.items ?? []).map((i) => ({ kind: "inbox", key: i.key, type: i.type, text: `${INBOX[i.type]?.icon ?? "•"} ${i.text}` }));
    const d = shared("jira.mine") ?? {};
    const issues = [...(d.working ?? []), ...(d.yourMove ?? []), ...(d.stuck ?? []), ...(d.ownerless ?? [])]
      .map((i) => ({ kind: "issue", key: i.key, text: i.summary, status: i.status }));
    return [...inbox, ...issues];
  }

  rows() {
    const q = this.input.value().trim().toLowerCase();
    const match = (r) => !q || r.key.toLowerCase().includes(q) || r.text.toLowerCase().includes(q);
    return [...this.local().filter(match), ...this.remote];
  }

  // Debounced; only when nothing local matches, so typing a known key costs no Jira call.
  search(cx) {
    const q = this.input.value().trim(), n = ++this.searches;
    this.remote = [];
    if (q.length < 3 || this.rows().length) return;
    cx.timer.after(400, (cx) => {
      if (n !== this.searches) return;
      cx.spawn(async (cx) => {
        const found = await jira(exec, (ms) => cx.sleep(ms)).search(searchJql(q), 15).catch(() => []);
        if (n !== this.searches) return;
        this.remote = found.map((i) => ({ kind: "remote", key: i.key, text: i.summary, status: i.status }));
        cx.notify();
      });
    });
  }

  go(row, tab, cx) {
    closeOverlay(props().overlay);
    if (!row) return;
    if (tab) return openOverlay({ ...DIALOG, props: { key: row.key } });
    if (row.kind === "inbox") return run("jira.inbox"); // the inbox runs the item's action on Enter
    const w = work(row.key);
    if (w.lead) return run(w.lead.status ? "agent.focus" : "pane.focus", { terminal: w.lead.address });
    if (w.space) return resume(row.key, w.space, null);
    // A worktree without a space resumes too; Start (repo and branch to pick) lives in the dialog.
    cx.spawn(async () => {
      const worktree = await worktreeFor(row.key, localStorage.getItem("repo")).catch(() => null);
      if (mainAction(w, worktree) === "resume") resume(row.key, null, worktree);
      else openOverlay({ ...DIALOG, props: { key: row.key } });
    });
  }

  // What Enter does on a row, said before it is pressed.
  action(r, w) {
    if (r.kind === "inbox") return { send: "send to agent", focus: "go to agent", open: "open issue", cleanup: "clean up" }[INBOX[r.type]?.act] ?? "open";
    if (w.lead) return w.lead.status ? `go to agent · ${w.lead.status}${w.helpers.length ? ` +${w.helpers.length}` : ""}` : "go to terminal";
    return w.space ? "resume" : "open";
  }

  render() {
    const t = theme(), rows = this.rows();
    this.at = Math.min(this.at, Math.max(0, rows.length - 1));
    return v_flex().id("switcher").size_full().p(12).gap(8).bg(t.popover).text_size(13)
      .on_key_down((e, cx) => {
        const d = direction(e, { typing: true }); // letters go to the search field
        if (d === "down") this.at = Math.min(this.at + 1, rows.length - 1);
        else if (d === "up") this.at = Math.max(this.at - 1, 0);
        else if (e.key === "enter") this.go(rows[this.at], false, cx);
        else if (e.key === "tab") this.go(rows[this.at], true, cx);
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .child(Input.new(this.input).h(32).px(8).items_center().rounded(6).border(1).border_color(t.input).bg(t.background).text_color(t.foreground))
      .child(v_flex().id("switch-rows").flex_1().min_h(0).overflow_y_scrollbar()
        .when(rows.length === 0, (el) => el.child(div().p(8).text_color(t.dim).child(this.input.value().trim().length >= 3 ? "Searching TT…" : "Nothing here.")))
        .children(rows.flatMap((r, n) => {
          const w = work(r.key);
          const head = n === 0 || rows[n - 1].kind !== r.kind
            ? [div().id(`sw-head-${r.kind}`).flex_none().px(8).pt(n ? 8 : 2).pb(2).text_size(11).font_medium().text_color(t.dim)
              .child({ inbox: "Inbox", issue: "My issues", remote: "Found in TT" }[r.kind])] : [];
          return [...head, h_flex().id(`sw-${n}-${r.key}`).flex_none().px(8).py(5).gap(8).items_center().rounded(6).cursor_pointer()
            .when(n === this.at, (el) => el.bg(t.hover)).hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.go(r, false, cx))
            .child(div().size(7).rounded(4).flex_none().bg(r.status ? statusColor(r.status) : t.dim))
            .child(div().flex_none().text_color(t.accent).child(r.key))
            .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(r.text))
            .child(div().flex_none().text_size(11).text_color(w.lead?.status ? t[w.lead.status] ?? t.dim : t.dim)
              .child(`${n === this.at ? "↵ " : ""}${this.action(r, w)}`))];
        })))
      .child(div().flex_none().text_size(11).text_color(t.dim).child("↑↓ or ctrl+j/k move · ↵ do it · ⇥ open the issue · esc close"));
  }
}
