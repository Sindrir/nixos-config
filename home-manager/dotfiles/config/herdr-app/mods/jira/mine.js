// The "My issues" sidebar section (props.part "mine"). It is the one poller: it shares what it
// finds (jira.issues, jira.unseen, …) for the dialog and the sidebar chips, and turns changes into toasts.
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { appHome, checking, exec, hc, home, nextCommand, notify, openOverlay, readTextFile, run, setShared, shared, theme, watchFolder, window, writeTextFile } from "herdr";
import { INBOX, JQL, agentInbox, direction, pruneInbox, serial, unionInbox, dismiss, groupMine, isOpenBlocker, mergeInbox, newLogLines, parseInbox, pollEvents, pollInbox, sendFrame, statusColor, unblock } from "./lib.js";
import { jira } from "./jira.js";
import { work } from "./herdr-work.js";

const POLL_MS = 120_000;
const DIALOG = { mod: "jira", kind: "dialog", width: 1400, height: 0.85 };
const message = (error) => String(error?.message ?? error);
const STATE_DIR = `${home()}/.local/state/tt`, INBOX_FILE = `${STATE_DIR}/inbox.json`;

export class Mine {
  init(cx) {
    this.data = shared("jira.mine") ?? null;
    this.error = "";
    this.polling = false;
    this.adopting = new Set();
    this.inbox = shared("jira.inbox") ?? { items: [], dismissed: [] };
    this.write = serial();
    this.at = 0;
    this.handle = cx.focus_handle();
    if (checking()) return;
    // Merge, don't replace: items may have arrived while the file was read.
    cx.spawn(async (cx) => { this.inbox = unionInbox(parseInbox(await readTextFile(INBOX_FILE)), this.inbox); setShared("jira.inbox", this.inbox); cx.notify(); });
    cx.timer.every(5_000, (cx) => this.tickAgents(cx));
    // Key commands for this mod ("<mod>:<command>" in keys.json, or a toast's action).
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "inbox" || command === "focus") { this.at = 0; this.handle.focus(); }
        if (command === "switch") openOverlay({ mod: "jira", kind: "dialog", width: 720, height: 0.6, props: { switcher: true } });
        cx.notify();
      }
    });
    // exec rejects when the script can't start: report, don't crash.
    cx.spawn(async () => this.ensureSidebar().catch((e) => notify({ title: "Jira sidebar patch failed; the old sidebar stays", body: message(e), level: "error" })));
    this.poll(cx);
    cx.timer.every(POLL_MS, (cx) => { if (window()?.visible) this.poll(cx); });
    this.watchLog(cx);
  }

  poll(cx) {
    if (this.polling) return;
    this.polling = true;
    cx.spawn(async (cx) => {
      try {
        const api = jira(exec, (ms) => cx.sleep(ms));
        const [mine, stuck, ownerless, release] = await Promise.all([api.search(JQL.mine, 100), api.search(JQL.stuck), api.search(JQL.ownerless, 30), api.count(JQL.release)]);
        const prev = shared("jira.snapshot") ?? {};
        const changedJql = JQL.changed(mine.map((i) => i.key));
        const changed = new Set(changedJql ? (await api.search(changedJql, 100)).map((i) => i.key) : []);
        // Only changed or new issues are viewed (comments, links): a quiet poll costs no views.
        const viewed = await Promise.all(mine.filter((i) => changed.has(i.key) || !prev[i.key]).map((i) => api.view(i.key).catch(() => null)));
        const details = Object.fromEntries(viewed.filter(Boolean).map((d) => [d.key, d]));
        const snapshot = {}, blockedBy = { ...(shared("jira.blockedBy") ?? {}) };
        for (const i of mine) {
          const d = details[i.key];
          snapshot[i.key] = d ? { status: i.status, comments: d.commentCount, lastAuthorId: d.comments[0]?.authorId ?? "" } : { ...prev[i.key], status: i.status };
          if (!d) continue;
          const open = d.links.filter(isOpenBlocker).map((l) => l.key);
          if (open.length) blockedBy[i.key] = open;
          else delete blockedBy[i.key];
        }
        for (const key of Object.keys(blockedBy)) if (!snapshot[key]) delete blockedBy[key];
        const resolvedJql = JQL.resolved([...new Set(Object.values(blockedBy).flat())]);
        const resolved = new Set(resolvedJql ? (await api.search(resolvedJql, 100)).map((i) => i.key) : []);
        const unblocked = unblock(blockedBy, resolved);
        const me = shared("jira.me") ?? (await api.myAccountId());
        const unseen = new Set(shared("jira.unseen") ?? []);
        for (const event of pollEvents(prev, snapshot, me)) if (event.kind === "comment") unseen.add(event.key);
        // The first poll takes the current stuck list as known, so old ones don't flood the inbox.
        const stuckKeys = stuck.map((i) => i.key);
        this.addInbox(pollInbox({ prev, next: snapshot, me, unblocked: unblocked.events, stuck: stuckKeys, stuckBefore: shared("jira.stuck") ?? stuckKeys }), cx);
        setShared("jira.stuck", stuckKeys);
        const pruned = pruneInbox(this.inbox, new Set(mine.map((i) => i.key)));
        if (JSON.stringify(pruned) !== JSON.stringify(this.inbox)) this.saveInbox(pruned, cx);
        const blocked = new Set(Object.keys(unblocked.blockedBy));
        this.data = { ...groupMine(mine, { stuck, blocked }), ownerless, release };
        setShared("jira.mine", this.data);
        setShared("jira.snapshot", snapshot);
        setShared("jira.blockedBy", unblocked.blockedBy);
        setShared("jira.unseen", [...unseen].filter((key) => snapshot[key]));
        setShared("jira.issues", Object.fromEntries(mine.map((i) => [i.key, { status: i.status, summary: i.summary, blocked: blocked.has(i.key) }])));
        if (me) setShared("jira.me", me);
        this.error = "";
      } catch (e) { this.error = message(e); }
      this.polling = false;
      cx.notify();
    });
  }

  saveInbox(next, cx) {
    this.inbox = next;
    this.at = Math.min(this.at, Math.max(0, next.items.length - 1));
    setShared("jira.inbox", next);
    // One write at a time, each with the inbox as it is then, so an older state never lands last.
    cx.spawn(() => this.write(async () => {
      await exec("mkdir", ["-p", STATE_DIR]);
      await writeTextFile(INBOX_FILE, JSON.stringify(this.inbox), await readTextFile(INBOX_FILE));
    }).catch((e) => notify({ title: "Could not save the Jira inbox", body: message(e), level: "error" })));
    cx.notify();
  }

  addInbox(change, cx) {
    const before = new Set(this.inbox.items.map((i) => `${i.id}:${i.count}`));
    const next = mergeInbox(this.inbox, change, Date.now());
    if (JSON.stringify(next) === JSON.stringify(this.inbox)) return;
    for (const i of next.items) if (!before.has(`${i.id}:${i.count}`)) notify({ title: `${INBOX[i.type].icon} ${i.text}`, level: "info", action: { name: "jira.inbox" } });
    this.saveInbox(next, cx);
  }

  tickAgents(cx) {
    const issues = shared("jira.issues");
    if (!issues) return;
    this.addInbox(agentInbox(issues, Object.fromEntries(Object.keys(issues).map((k) => [k, work(k)]))), cx);
  }

  act(item, cx) {
    if (!item) return;
    const w = work(item.key), kind = INBOX[item.type]?.act;
    const open = () => openOverlay({ ...DIALOG, props: { key: item.key } });
    if (kind === "focus") return w.lead ? run("agent.focus", { terminal: w.lead.address }) : open();
    if (kind === "open" || (kind === "send" && !w.lead)) return open();
    if (kind === "send") {
      // hc send won't type into a blocked agent; it is waiting on you, so say that.
      if (w.lead.status === "blocked") return notify({ title: `${item.key}: the agent is waiting for you`, body: "Answer it first, then send the update again.", level: "warning" });
      cx.spawn(async (cx) => {
        let text = item.text;
        if (item.type !== "unblocked") {
          const detail = await jira(exec, (ms) => cx.sleep(ms)).view(item.key).catch(() => null);
          const me = shared("jira.me");
          const comments = detail?.comments.filter((c) => !me || c.authorId !== me).slice(0, Math.max(item.count, 1)).map((c) => `${c.author}: ${c.body}`).join("\n\n");
          if (comments) text += `. Latest comments:\n${comments}`;
        } else text += ": you can continue.";
        const r = await hc(["send", w.lead.address, sendFrame(item.key, text)]);
        if (r.code === 0) this.saveInbox(dismiss(this.inbox, item.id), cx);
        else notify({ title: `${item.key}: the agent is gone. Open the issue instead.`, level: "warning", action: { name: "jira.inbox" } });
      });
      return;
    }
    // cleanup: the dialog shows every check and only cleans up when all pass.
    if (!w.space?.folder) return notify({ title: `${item.key}: nothing to clean up`, body: "No space or worktree found for it.", level: "warning" });
    openOverlay({ mod: "jira", kind: "dialog", modal: true, width: 560, height: 330, props: { cleanup: {
      key: item.key, folder: w.space.folder, space: { id: w.space.id, name: w.space.name },
      lead: w.lead ? { address: w.lead.address, status: w.lead.status } : null } } });
  }

  // tt appends one JSON line per write; each new line becomes a toast and a fresh poll.
  watchLog(cx) {
    const dir = `${home()}/.local/state/tt`, file = `${dir}/log.jsonl`;
    const lines = async () => ((await readTextFile(file)) ?? "").split("\n").filter(Boolean);
    cx.spawn(async (cx) => {
      await exec("mkdir", ["-p", dir]);
      let seen = (await lines()).length;
      for (;;) {
        await watchFolder(dir);
        const now = await lines();
        for (const line of newLogLines(seen, now)) {
          try {
            const entry = JSON.parse(line);
            notify({ title: `${entry.key}: ${entry.action}`, body: entry.by === "agent" ? "by an agent, through tt" : "through tt", level: "info" });
          } catch { /* a half-written line: shown on the next change */ }
        }
        seen = now.length;
        this.poll(cx);
      }
    });
  }

  // Re-creates mods/sheet-side-jira when Herdr shipped a new sheet-side or chip.js/lib.js changed.
  async ensureSidebar() {
    const app = appHome(), clone = `${app}/mods/sheet-side-jira`, own = `${app}/mods/jira`;
    const [installed, base, chip, chipCopy, lib, libCopy] = await Promise.all([
      readTextFile(`${app}/installed.json`), readTextFile(`${clone}/.base`),
      readTextFile(`${own}/chip.js`), readTextFile(`${clone}/chip.js`), readTextFile(`${own}/lib.js`), readTextFile(`${clone}/lib.js`)]);
    const upstream = JSON.stringify(JSON.parse(installed ?? "{}")["sheet-side"] ?? null);
    if (base?.trim() === upstream && chip === chipCopy && lib === libCopy) return;
    const r = await exec(`${own}/patch-sidebar.sh`, []);
    notify(r.code === 0
      ? { title: "Sidebar re-patched for Jira", level: "success" }
      : { title: "Jira sidebar patch failed; the old sidebar stays", body: (r.stderr || r.stdout).slice(-600), level: "error" });
  }

  adopt(issue, cx) {
    if (this.adopting.has(issue.key)) return;
    this.adopting.add(issue.key);
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        // Under utvikling + assignee: Jira rule C makes me Ansvarlig utvikler.
        await jira(exec, (ms) => cx.sleep(ms)).assignMe(issue.key);
        notify({ title: `${issue.key} is yours now`, level: "success" });
      } catch (e) { notify({ title: `Could not take ${issue.key}`, body: message(e), level: "error" }); }
      this.adopting.delete(issue.key);
      this.poll(cx);
    });
  }

  render() {
    const t = theme(), d = this.data;
    const unseen = new Set(shared("jira.unseen") ?? []);
    const header = (text) => div().px(8).pt(8).pb(2).text_size(11).font_medium().text_color(t.dim).child(text);
    const item = (issue, extra) => {
      const w = work(issue.key), agent = w.lead?.status ? w.lead : null;
      return h_flex().id(`mine-${issue.key}`).px(8).py(4).gap(6).items_center().rounded(6).cursor_pointer().flex_none()
        .hover((s) => s.bg(t.hover))
        .on_click(() => (agent ? run("agent.focus", { terminal: agent.address }) : openOverlay({ ...DIALOG, props: { key: issue.key } })))
        .child(div().size(7).rounded(4).flex_none().bg(statusColor(issue.status)))
        .child(div().flex_none().text_color(t.accent).child(issue.key))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(issue.summary))
        .when(unseen.has(issue.key), (el) => el.child(div().flex_none().text_color(t.accent).child("●")))
        .when(Boolean(agent), (el) => el.child(div().flex_none().text_size(11).text_color(t[agent.status] ?? t.dim).child(agent.status)))
        .when(w.helpers.length > 0, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(`+${w.helpers.length}`)))
        .when(w.otherLeads.length > 0, (el) => el.child(div().flex_none().text_size(11).text_color(t.blocked).child("⚠ 2 leads")))
        .when(Boolean(extra), (el) => el.child(extra));
    };
    const box = this.inbox.items, focused = this.handle.is_focused();
    const inboxRows = box.length ? [header(`Inbox (${box.length})`), ...box.map((i, n) => h_flex().id(`inbox-${i.id}`).px(8).py(4).gap(6).items_center().rounded(6).cursor_pointer().flex_none()
      .when(focused && n === this.at, (el) => el.bg(t.hover))
      .hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.act(i, cx))
      .child(div().flex_none().child(INBOX[i.type]?.icon ?? "•"))
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(i.text + (i.count > 1 ? ` (${i.count})` : "")))
      .child(div().id(`x-${i.id}`).flex_none().px(4).text_color(t.dim).hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => { cx.stop_propagation(); this.saveInbox(dismiss(this.inbox, i.id), cx); }).child("×")))] : [];
    const group = (title, issues, extra) => (issues?.length ? [header(`${title} (${issues.length})`), ...issues.map((i) => item(i, extra?.(i)))] : []);
    const take = (issue) => div().id(`take-${issue.key}`).flex_none().px(6).rounded(4).border(1).border_color(t.border).text_size(11)
      .text_color(t.foreground).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { cx.stop_propagation(); this.adopt(issue, cx); })
      .child(this.adopting.has(issue.key) ? "…" : "That's me");
    return v_flex().id("mine").size_full().bg(t.chrome).text_size(12.5)
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (!box.length && e.key !== "escape") return;
        const d = direction(e);
        if (d === "down") this.at = Math.min(this.at + 1, box.length - 1);
        else if (d === "up") this.at = Math.max(this.at - 1, 0);
        else if (e.key === "enter") this.act(box[this.at], cx);
        else if (e.key === "delete" || e.key === "backspace" || e.key === "x") { if (box[this.at]) this.saveInbox(dismiss(this.inbox, box[this.at].id), cx); }
        else if (e.key === "escape") this.handle.release();
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .child(div().px(16).py(8).flex_none().text_size(11.5).font_medium().text_color(t.dim).child("My issues"))
      .child(v_flex().id("mine-list").flex_1().min_h(0).px(8).overflow_y_scrollbar()
        .children(inboxRows)
        .when(!d && !this.error, (el) => el.child(div().px(8).text_color(t.dim).child("Loading…")))
        .when(Boolean(this.error), (el) => el.child(div().px(8).text_color(t.blocked).child(this.error)))
        .when(Boolean(d), (el) => el
          .children([...group("Working", d.working), ...group("Your move", d.yourMove), ...group("Stuck", d.stuck), ...group("Ownerless", d.ownerless, take)])
          .child(div().id("mine-release").px(8).py(6).flex_none().text_size(11).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground))
            .on_click(() => openOverlay({ ...DIALOG, props: { view: "release" } }))
            .child(`${d.stage} in stage · ${d.release} waiting for release`))));
  }
}
