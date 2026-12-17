// The "My issues" sidebar section (props.part "mine"). It is the one poller: it shares what it
// finds (jira.issues, jira.unseen, …) for the dialog and the sidebar chips, and turns changes into toasts.
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, appHome, checking, exec, home, notify, openOverlay, readTextFile, run, setShared, shared, spaces, terminals, theme, watchFolder, window } from "herdr";
import { JQL, groupMine, isOpenBlocker, mentions, newLogLines, pollEvents, statusColor, unblock } from "./lib.js";
import { jira } from "./jira.js";

const POLL_MS = 120_000;
const DIALOG = { mod: "jira", kind: "dialog", width: 1400, height: 0.85 };
const message = (error) => String(error?.message ?? error);

function agentFor(key) {
  const labelled = new Set(terminals().filter((x) => x.labels?.["jira.key"] === key).map((x) => x.address));
  return agents().find((a) => labelled.has(a.address))
    ?? agents().find((a) => { const s = spaces().find((s) => s.id === a.space); return mentions(s?.branch, key) || mentions(s?.name, key); });
}

export class Mine {
  init(cx) {
    this.data = shared("jira.mine") ?? null;
    this.error = "";
    this.polling = false;
    this.adopting = new Set();
    if (checking()) return;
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
        for (const event of [...pollEvents(prev, snapshot, me), ...unblocked.events]) {
          if (event.kind === "comment") unseen.add(event.key);
          notify({ title: event.text, level: event.kind === "unblocked" ? "success" : "info" });
        }
        const blocked = new Set(Object.keys(unblocked.blockedBy));
        this.data = { ...groupMine(mine, { stuck, blocked }), ownerless, release };
        setShared("jira.mine", this.data);
        setShared("jira.snapshot", snapshot);
        setShared("jira.blockedBy", unblocked.blockedBy);
        setShared("jira.unseen", [...unseen].filter((key) => snapshot[key]));
        setShared("jira.issues", Object.fromEntries(mine.map((i) => [i.key, { status: i.status, blocked: blocked.has(i.key) }])));
        if (me) setShared("jira.me", me);
        this.error = "";
      } catch (e) { this.error = message(e); }
      this.polling = false;
      cx.notify();
    });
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
      const agent = agentFor(issue.key);
      return h_flex().id(`mine-${issue.key}`).px(8).py(4).gap(6).items_center().rounded(6).cursor_pointer().flex_none()
        .hover((s) => s.bg(t.hover))
        .on_click(() => (agent ? run("agent.focus", { terminal: agent.address }) : openOverlay({ ...DIALOG, props: { key: issue.key } })))
        .child(div().size(7).rounded(4).flex_none().bg(statusColor(issue.status)))
        .child(div().flex_none().text_color(t.accent).child(issue.key))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(issue.summary))
        .when(unseen.has(issue.key), (el) => el.child(div().flex_none().text_color(t.accent).child("●")))
        .when(Boolean(agent), (el) => el.child(div().flex_none().text_size(11).text_color(t[agent.status] ?? t.dim).child(agent.status)))
        .when(Boolean(extra), (el) => el.child(extra));
    };
    const group = (title, issues, extra) => (issues?.length ? [header(`${title} (${issues.length})`), ...issues.map((i) => item(i, extra?.(i)))] : []);
    const take = (issue) => div().id(`take-${issue.key}`).flex_none().px(6).rounded(4).border(1).border_color(t.border).text_size(11)
      .text_color(t.foreground).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { cx.stop_propagation(); this.adopt(issue, cx); })
      .child(this.adopting.has(issue.key) ? "…" : "That's me");
    return v_flex().size_full().bg(t.chrome).text_size(12.5)
      .child(div().px(16).py(8).flex_none().text_size(11.5).font_medium().text_color(t.dim).child("My issues"))
      .child(v_flex().id("mine-list").flex_1().min_h(0).px(8).overflow_y_scrollbar()
        .when(!d && !this.error, (el) => el.child(div().px(8).text_color(t.dim).child("Loading…")))
        .when(Boolean(this.error), (el) => el.child(div().px(8).text_color(t.blocked).child(this.error)))
        .when(Boolean(d), (el) => el
          .children([...group("Working", d.working), ...group("Your move", d.yourMove), ...group("Stuck", d.stuck), ...group("Ownerless", d.ownerless, take)])
          .child(div().id("mine-release").px(8).py(6).flex_none().text_size(11).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground))
            .on_click(() => openOverlay({ ...DIALOG, props: { view: "release" } }))
            .child(`${d.stage} in stage · ${d.release} waiting for release`))));
  }
}
