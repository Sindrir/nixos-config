// Jira issues through Atlassian's CLI (acli), which holds the login. Starting an
// issue makes a worktree from develop and a space with Claude Code on it.
// props.part "mine" is the sidebar section (mine.js); props.key / props.view open the dialog there.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, ScrollHandle, TextView } from "gpui-base";
import { checking, closeOverlay, exec, notify, panes, pickFolder, props, run, setShared, shared, spaces, theme, window } from "herdr";
import { IN_PROGRESS, READY, VIEWS, branchFor, byStatus, existingBranch, direction, mainAction, movesFor, statusColor, taskFor } from "./lib.js";
import { reposWithBranch, resume as resumeWork, work as workOf, worktreeFor, worktreeRoot } from "./herdr-work.js";
import { jira } from "./jira.js";
import { Mine } from "./mine.js";
import { Switcher } from "./switch.js";
import { Cleanup } from "./cleanup.js";

const LIMIT = 50;
const REFRESH_MS = 120_000;

const message = (error) => String(error?.message ?? error);
const api = (cx) => jira(exec, (ms) => cx.sleep(ms));

async function git(cwd, args, timeout) {
  const r = await exec("git", args, { cwd, timeout });
  return { ok: r.code === 0, out: r.stdout.trim(), err: (r.stderr || r.stdout).trim() };
}

async function mainCheckout(folder) {
  const r = await git(folder, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  return r.ok ? r.out.replace(/\/\.git$/, "") : null;
}

// New work branches from develop, or the default branch in repos without one.
async function baseBranch(repo) {
  for (const ref of ["origin/develop", "origin/HEAD"]) {
    if ((await git(repo, ["rev-parse", "--verify", "--quiet", ref])).ok) return ref;
  }
  return "HEAD";
}

async function addWorktree(repo, branch) {
  if (!(await git(repo, ["check-ref-format", "--branch", branch])).ok) throw new Error(`"${branch}" is not a valid branch name.`);
  const path = `${await worktreeRoot()}/${repo.split("/").at(-1)}/${branch.replace(/\//g, "-")}`;
  const exists = (await git(repo, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`])).ok;
  if (!exists && (await git(repo, ["remote"])).out.split("\n").includes("origin")) {
    const fetched = await git(repo, ["fetch", "origin"], 120_000);
    if (!fetched.ok) throw new Error(`git fetch failed: ${fetched.err}`);
  }
  // A branch only on GitHub (pushed from another machine, or a local one deleted) continues from there.
  const remote = !exists && (await git(repo, ["show-ref", "--verify", "--quiet", `refs/remotes/origin/${branch}`])).ok;
  const args = exists ? [path, branch]
    : remote ? ["--track", "-b", branch, path, `origin/${branch}`]
    : ["--no-track", "-b", branch, path, await baseBranch(repo)];
  const added = await git(repo, ["worktree", "add", ...args], 600_000);
  if (!added.ok) throw new Error(added.err || "git worktree add failed.");
  return path;
}

export default class Jira extends View {
  init(_props, cx) {
    if (props()?.part === "mine") {
      this.mine = new Mine();
      this.mine.init(cx);
      return;
    }
    if (props()?.cleanup) {
      this.cleanup = new Cleanup();
      this.cleanup.init(cx);
      return;
    }
    if (props()?.switcher) {
      this.switcher = new Switcher();
      this.switcher.init(cx);
      return;
    }
    this.view = VIEWS.find((v) => v.id === props()?.view) ?? VIEWS[0];
    this.issues = null; // null: loading
    this.error = "";
    this.selected = null; // the issue shown on the right
    this.detail = null; // null: loading
    this.context = null;
    this.detailError = "";
    this.moving = null; // { issue, move } while a status change waits for confirmation
    this.moveBusy = false;
    this.repos = [];
    this.starting = null; // the issue whose start form is open
    this.busy = false;
    this.branch = InputState.new({ value: "", placeholder: "branch name" });
    this.handle = cx.focus_handle();
    this.list = ScrollHandle.new();
    if (checking()) return;
    cx.timer.after(50, () => this.handle.focus());
    if (props()?.key) this.select({ key: props().key, summary: "", status: "", type: "", priority: "" }, cx);
    this.load(cx);
    cx.timer.every(REFRESH_MS, (cx) => { if (window()?.visible) this.load(cx); });
  }

  load(cx) {
    const view = this.view;
    cx.spawn(async (cx) => {
      let issues = [], error = "";
      try {
        issues = byStatus(await api(cx).search(view.jql, LIMIT));
      } catch (e) { error = message(e); }
      if (view !== this.view) return; // another view was picked meanwhile
      // A failed refresh keeps the issues already shown.
      this.issues = error ? (this.issues ?? []) : issues;
      this.error = error;
      if (!this.selected && this.issues.length) this.select(this.issues[0], cx);
      else if (this.selected) this.loadDetail(cx);
      cx.notify();
    });
  }

  select(issue, cx) {
    this.selected = issue;
    this.detail = null;
    this.context = null;
    this.detailError = "";
    if (!this.busy) this.starting = null;
    if (!this.moveBusy) this.moving = null;
    const unseen = shared("jira.unseen") ?? [];
    if (unseen.includes(issue.key)) setShared("jira.unseen", unseen.filter((key) => key !== issue.key));
    this.loadDetail(cx);
    cx.notify();
  }

  loadDetail(cx) {
    const { key } = this.selected;
    cx.spawn(async (cx) => {
      let detail = null, error = "";
      try {
        detail = await api(cx).view(key);
      } catch (e) { error = message(e); }
      if (key !== this.selected?.key) return; // another issue was picked meanwhile
      this.detail = detail ?? this.detail;
      this.detailError = error;
      cx.notify();
      // An existing worktree for the issue turns Start into Resume.
      const path = await worktreeFor(key, this.repo ?? localStorage.getItem("repo")).catch(() => null);
      if (key !== this.selected?.key) return;
      this.worktree = path ? { key, path } : null;
      cx.notify();
      if (!detail) return;
      // The context takes several seconds (parent, siblings, count): show the issue first.
      const context = await api(cx).context(detail).catch(() => null);
      if (key !== this.selected?.key) return;
      this.context = context ?? this.context;
      cx.notify();
    });
  }

  show(view, cx) {
    this.view = view;
    this.issues = null;
    this.error = "";
    this.selected = null;
    this.starting = null;
    if (!this.moveBusy) this.moving = null;
    this.load(cx);
    cx.notify();
  }

  open(issue, cx) {
    this.starting = issue;
    this.startError = "";
    this.move = false;
    this.suggested = branchFor(issue);
    this.existing = null; // { where, ahead, subject, when } of the issue's earlier branch
    this.branch.set_value(this.suggested);
    cx.timer.after(50, () => this.branch.focus()); // Enter starts, Esc cancels (keys())
    cx.notify();
    cx.spawn(async (cx) => {
      const local = new Set(spaces().filter((s) => !s.machine).flatMap((s) => s.tabs.map((tab) => tab.id)));
      const folders = new Set(panes().filter((p) => local.has(p.tab) && p.cwd).map((p) => p.cwd));
      const last = localStorage.getItem("repo");
      const found = await Promise.all([...(last ? [last] : []), ...folders].map((f) => mainCheckout(f).catch(() => null)));
      this.repos = [...new Set([...found.filter(Boolean), ...this.repos])];
      this.repo ??= this.repos[0];
      this.hits = new Set();
      cx.notify();
      this.suggest(cx);
      // The issue's earlier work may be in a repo not open anywhere: those go first, and one is picked
      // unless the user picked a repo meanwhile.
      const picked = this.repo;
      const hits = await reposWithBranch(issue.key, this.repos).catch(() => []);
      if (issue !== this.starting || !hits.length) return;
      this.hits = new Set(hits);
      this.repos = [...new Set([...hits, ...this.repos])];
      if (this.repo === picked && !this.hits.has(picked)) { this.repo = hits[0]; this.suggest(cx); }
      cx.notify();
    });
  }

  // Earlier work on the issue in the chosen repo: its branch replaces the new name, unless that was edited.
  suggest(cx) {
    const { starting: issue, repo } = this;
    if (!issue || !repo) return;
    cx.spawn(async (cx) => {
      const refs = await git(repo, ["for-each-ref", "--sort=-committerdate", "--format=%(refname)", "refs/heads", "refs/remotes/origin"]);
      const lines = refs.ok ? refs.out.split("\n") : [];
      const found = existingBranch(lines, issue.key);
      let existing = null;
      if (found) {
        const local = lines.includes(`refs/heads/${found}`);
        const ref = local ? found : `origin/${found}`;
        const [ahead, last] = await Promise.all([
          git(repo, ["rev-list", "--count", `${await baseBranch(repo)}..${ref}`]), git(repo, ["log", "-1", "--format=%s%n%cr", ref])]);
        const [subject, when] = last.ok ? last.out.split("\n") : [];
        existing = { where: local ? "local" : "on GitHub", ahead: ahead.ok ? Number(ahead.out) : null, subject, when };
      }
      if (issue !== this.starting || repo !== this.repo || this.branch.value().trim() !== this.suggested) return;
      this.suggested = found ?? branchFor(issue);
      this.existing = existing;
      this.branch.set_value(this.suggested);
      cx.notify();
    });
  }

  browse(cx) {
    cx.spawn(async (cx) => {
      try {
        const folder = await pickFolder({ prompt: "Choose a repository" });
        if (!folder) return;
        const repo = await mainCheckout(folder);
        if (!repo) throw new Error(`${folder} is not in a git repository.`);
        this.repos = [...new Set([repo, ...this.repos])];
        this.repo = repo;
        this.startError = "";
        this.suggest(cx);
      } catch (e) { this.startError = message(e); }
      cx.notify();
    });
  }

  start(cx) {
    if (this.busy || !this.repo) return;
    const { starting: issue, repo, move } = this;
    const branch = this.branch.value().trim();
    this.busy = true;
    this.startError = "";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const folder = await addWorktree(repo, branch);
        localStorage.setItem("repo", repo);
        run("space.new", { folder, machine: "", tab: issue.key, argv: ["claude"], task: taskFor(issue) });
        this.starting = null;
        if (move) await this.moveToInProgress(issue, cx);
        if (props()?.overlay) closeOverlay(props().overlay);
        else this.load(cx);
      } catch (e) { this.startError = message(e); }
      this.busy = false;
      cx.notify();
    });
  }

  // The agent is already running, so a failure here is a toast, not a failed start.
  async moveToInProgress(issue, cx) {
    try { this.warn(issue, await api(cx).move(issue, { to: IN_PROGRESS, assign: "me" })); }
    catch (e) { this.warn(issue, [message(e)]); }
  }

  warn({ key }, problems) {
    if (problems.length) notify({ title: `${key} was not fully updated in Jira`, body: problems.join("\n"), level: "error" });
  }

  openMove(issue, move, cx) {
    this.moving = { issue, move };
    this.moveError = "";
    cx.notify();
  }

  confirmMove(cx) {
    if (this.moveBusy) return;
    const { issue, move } = this.moving;
    this.moveBusy = true;
    this.moveError = "";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        this.warn(issue, await api(cx).move(issue, move));
        this.moving = null;
      } catch (e) { this.moveError = message(e); }
      this.moveBusy = false;
      this.load(cx);
      cx.notify();
    });
  }

  browser({ key }, cx) {
    cx.spawn(async (cx) => {
      try { await api(cx).web(key); }
      catch (e) { notify({ title: `Could not open ${key}`, body: message(e), level: "error" }); }
    });
  }

  button(id, label, on_click, { primary = false, selected = false } = {}) {
    const t = theme();
    return div().id(id).px(10).py(4).rounded(6).border(1).cursor_pointer()
      .border_color(selected ? t.accent : t.border)
      .bg(primary ? t.solid : selected ? t.selected : t.surface)
      .text_color(primary ? t.solid_foreground : t.foreground)
      .when(!primary, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click(on_click).child(label);
  }

  renderStart(issue) {
    const t = theme();
    const e = this.branch.value().trim() === this.suggested ? this.existing : null;
    const work = e && [e.ahead == null ? null : `${e.ahead} commit${e.ahead === 1 ? "" : "s"} ahead of the base branch`,
      e.subject && `last: "${e.subject}" ${e.when}`].filter(Boolean).join(" · ");
    return v_flex().gap(8).p(10).rounded(6).bg(t.raised)
      .child(h_flex().gap(6).flex_wrap().items_center()
        .child(div().text_color(t.muted).child("Repository"))
        .children(this.repos.map((repo) => this.button(`repo-${repo}`, `${this.hits?.has(repo) ? "● " : ""}${repo.split("/").at(-1)}`,
          (_e, cx) => { this.repo = repo; this.suggest(cx); cx.notify(); }, { selected: repo === this.repo })))
        .child(this.button("browse", "Other…", (_e, cx) => this.browse(cx))))
      .when(Boolean(e), (el) => el.child(v_flex().gap(2).p(8).rounded(6).border_l(3).border_color(t.accent).bg(t.selected)
        .child(div().font_weight(700).text_color(t.foreground).child(`Found earlier work: existing branch (${e.where})`))
        .when(Boolean(work), (el) => el.child(div().text_color(t.muted).child(work)))
        .child(div().text_color(t.muted).child("Starting continues this branch. Edit the name below to branch fresh instead."))))
      .child(Input.new(this.branch).h(30).px(8).items_center().rounded(6).border(1)
        .border_color(e ? t.accent : t.input).bg(t.background).text_color(t.foreground))
      .when(issue.status === READY, (el) => el.child(h_flex().child(this.button("move",
        `${this.move ? "☑" : "☐"} Assign to me and move to ${IN_PROGRESS}`,
        (_e, cx) => { this.move = !this.move; cx.notify(); }, { selected: this.move }))))
      .when(Boolean(this.startError), (el) => el.child(div().text_color(t.blocked).child(this.startError)))
      .child(h_flex().gap(6)
        .child(this.button("go", this.busy ? "Starting…" : !this.repo ? "Choose a repository first" : e ? "Continue on existing branch" : "Start Claude",
          (_e, cx) => this.start(cx), { primary: Boolean(this.repo) && !this.busy }))
        .child(this.button("cancel", "Cancel", (_e, cx) => { if (!this.busy) this.starting = null; cx.notify(); })));
  }

  renderMove({ issue, move }) {
    const t = theme();
    const line = (text) => div().text_color(t.foreground).child(`• ${text}`);
    return v_flex().gap(8).p(10).rounded(6).bg(t.raised)
      .child(h_flex().gap(8).items_center().child(this.badge(issue.status)).child("→").child(this.badge(move.to)))
      .when(Boolean(move.note), (el) => el.child(div().text_color(t.muted).child(move.note)))
      .when(move.assign === "me", (el) => el.child(line("Assign it to me")))
      .when(move.assign === "nobody", (el) => el.child(line("Remove the assignee")))
      .when(Boolean(this.moveError), (el) => el.child(div().text_color(t.blocked).child(this.moveError)))
      .child(h_flex().gap(6)
        .child(this.button("move-go", this.moveBusy ? "Moving…" : `Move to ${move.to}`, (_e, cx) => this.confirmMove(cx), { primary: !this.moveBusy }))
        .child(this.button("move-cancel", "Cancel", (_e, cx) => { if (!this.moveBusy) this.moving = null; cx.notify(); })));
  }

  badge(status) {
    return div().flex_none().px(8).py(2).rounded(5).bg(statusColor(status)).text_color("#18181b")
      .text_size(12).font_weight(700).child(status || "No status");
  }

  renderContext(c) {
    const t = theme();
    const row = (section, i, prefix = "") => h_flex().id(`context-${section}-${i.key}`).gap(6).px(4).py(2).items_center().rounded(4)
      .cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { if (!i.self) this.select(i, cx); })
      .child(div().size(7).rounded(4).flex_none().bg(statusColor(i.status)))
      .child(div().flex_none().text_color(i.self ? t.foreground : t.accent).font_weight(i.self ? 700 : 400).child(i.key))
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(`${prefix}${i.summary}`))
      .when(Boolean(i.blocking), (el) => el.child(div().flex_none().child("🔒")));
    const group = (title, section, issues, more = 0, prefix) => (issues.length ? [
      div().pt(4).text_size(11).text_color(t.dim).child(title),
      ...issues.map((i) => row(section, i, prefix?.(i))),
      ...(more ? [div().px(4).text_size(11).text_color(t.dim).child(`+${more} more`)] : []),
    ] : []);
    const items = [
      ...group("Epic", "epic", c.epic ? [c.epic] : []),
      ...group("Parent", "parent", c.parent ? [c.parent] : []),
      ...group("Siblings", "sibling", c.siblings, c.more),
      ...group("Children", "child", c.children, c.moreChildren),
      ...group("Subtasks", "subtask", c.subtasks),
      ...group("Links", "link", c.links, 0, (l) => `${l.label}: `),
    ];
    return items.length ? v_flex().flex_none().gap(2).p(8).rounded(6).bg(t.raised).children(items) : div();
  }

  renderIssue(issue, { agent }) {
    const t = theme();
    const unseen = (shared("jira.unseen") ?? []).includes(issue.key);
    return v_flex().id(`issue-${issue.key}`).flex_none().gap(4).px(8).py(8).rounded(6).cursor_pointer()
      .border_b(1).border_color(t.border)
      .when(this.selected?.key === issue.key, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.select(issue, cx))
      .child(h_flex().gap(8).items_center()
        .child(this.badge(issue.status))
        .child(div().text_color(t.accent).child(issue.key))
        .when(unseen, (el) => el.child(div().text_color(t.accent).child("●")))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted)
          .child([issue.type, issue.priority].filter(Boolean).join(" · ")))
        .when(Boolean(agent?.status), (el) => el.child(div().text_color(t[agent.status] ?? t.unknown).child(`agent ${agent.status}`))))
      .child(div().text_color(t.foreground).child(issue.summary));
  }

  // The detail's main button, also Enter: go to the agent, resume the worktree, or open the start form.
  primaryAction() {
    const issue = this.detail ?? this.selected;
    if (!issue) return null;
    const work = workOf(issue.key), worktree = this.worktree?.key === issue.key ? this.worktree.path : null;
    const close = () => { if (props()?.overlay) closeOverlay(props().overlay); };
    const kind = mainAction(work, worktree);
    if (kind === "go") return { label: "Go to agent", run: () => { run(work.lead.status ? "agent.focus" : "pane.focus", { terminal: work.lead.address }); close(); } };
    if (kind === "resume") return { label: "Resume", run: () => { resumeWork(issue.key, work.space, worktree); close(); } };
    return { label: "Start", run: (cx) => { if (!this.busy) this.open(issue, cx); } };
  }

  step(by, cx) {
    const list = this.issues ?? [];
    if (!list.length) return;
    const at = list.findIndex((i) => i.key === this.selected?.key);
    const next = Math.max(0, Math.min(list.length - 1, (at < 0 ? 0 : at + by)));
    if (list[next].key !== this.selected?.key) this.select(list[next], cx);
    this.list.scroll_to_item(next);
  }

  // Keys while a form is open go to the form: Enter submits, Esc closes it, the rest is typing.
  keys(e, cx) {
    const k = e.key, d = direction(e);
    if (this.starting) {
      if (k === "enter") this.start(cx);
      else if (k === "escape" && !this.busy) { this.starting = null; this.handle.focus(); }
      else return;
    } else if (this.moving) {
      if (k === "enter") this.confirmMove(cx);
      else if (k === "escape" && !this.moveBusy) this.moving = null;
      else return;
    } else if (d === "down") this.step(1, cx);
    else if (d === "up") this.step(-1, cx);
    else if (d === "right" || d === "left") {
      const at = VIEWS.indexOf(this.view);
      this.show(VIEWS[(at + (d === "right" ? 1 : VIEWS.length - 1)) % VIEWS.length], cx);
    } else if (/^[1-9]$/.test(k) && VIEWS[Number(k) - 1]) this.show(VIEWS[Number(k) - 1], cx);
    else if (k === "enter") this.primaryAction()?.run(cx);
    else if (k === "o" && this.selected) this.browser(this.selected, cx);
    else if (k === "r") this.load(cx);
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  renderDetail({ space, agent, work }) {
    const t = theme(), { detail } = this, issue = detail ?? this.selected;
    const primary = this.primaryAction();
    const text = (id, markdown) => TextView.markdown(id, markdown).raw_html(false).selectable(true);
    const moves = movesFor(issue);
    return v_flex().id(`detail-${issue.key}`).size_full().gap(12).pl(16).pr(12).overflow_y_scrollbar()
      .child(h_flex().gap(8).items_center()
        .child(this.badge(issue.status))
        .child(div().flex_1())
        .child(this.button("browser", "Open in Jira", (_e, cx) => this.browser(issue, cx)))
        .child(this.button("primary", `${primary.label} ↵`, (_e, cx) => primary.run(cx), { primary: true })))
      .child(div().text_size(18).font_weight(700).text_color(t.foreground).child(`${issue.key}  ${issue.summary}`))
      .child(div().text_color(t.muted).child([issue.type, issue.priority,
        detail && (detail.assignee || "Unassigned"), detail && (detail.owners.length ? `Ansvarlig: ${detail.owners.join(", ")}` : "No owner"),
        detail && `updated ${detail.updated}`].filter(Boolean).join(" · ")))
      .when(Boolean(detail) && moves.length > 0 && this.moving?.issue.key !== issue.key, (el) => el.child(h_flex().gap(6).flex_wrap().items_center()
        .child(div().text_color(t.muted).child("Move to"))
        // Automated steps are shown, not offered: Jira makes them.
        .children(moves.map((move) => (move.auto
          ? div().text_color(t.dim).child(`${move.to} ${move.auto}`)
          : this.button(`move-${move.to}`, `${move.back ? "←" : "→"} ${move.to}`,
            (_e, cx) => { if (!this.moveBusy) this.openMove(issue, move, cx); }))))))
      .when(this.moving?.issue.key === issue.key, (el) => el.child(this.renderMove(this.moving)))
      .when(this.starting?.key === issue.key, (el) => el.child(this.renderStart(issue)))
      .when(Boolean(this.context), (el) => el.child(this.renderContext(this.context)))
      .when(Boolean(this.detailError), (el) => el.child(div().text_color(t.blocked).child(this.detailError)))
      .when(!detail && !this.detailError, (el) => el.child(div().text_color(t.muted).child("Loading…")))
      .when(Boolean(detail), (el) => el
        .child(detail.description ? text(`description-${issue.key}`, detail.description)
          : div().text_color(t.muted).child("No description."))
        .child(div().pt(8).border_t(1).border_color(t.border).font_weight(700).text_color(t.foreground)
          .child(detail.comments.length < detail.commentCount
            ? `Comments (${detail.comments.length} of ${detail.commentCount})` : `Comments (${detail.commentCount})`))
        .children(detail.comments.map((c) => v_flex().flex_none().gap(4).p(10).rounded(6).bg(t.raised)
          .child(div().text_size(11).text_color(t.muted).child(`${c.author} · ${c.created}`))
          .child(text(`comment-${c.id}`, c.body)))));
  }

  render() {
    if (this.mine) return this.mine.render();
    if (this.switcher) return this.switcher.render();
    if (this.cleanup) return this.cleanup.render();
    const t = theme();
    const work = ({ key }) => { const w = workOf(key); return { space: w.space, agent: w.lead, work: w }; };
    // In a dialog Herdr takes Esc and closes it; in a tab Esc reaches keys() and only cancels the form.
    const esc = props()?.overlay ? "esc close" : "esc cancel";
    const hint = this.starting ? `↵ start Claude · ${esc}`
      : this.moving ? `↵ confirm the move · ${esc}`
      : `↑↓/jk issue · ←→/hl or 1–${VIEWS.length} view · ↵ ${this.primaryAction()?.label.toLowerCase() ?? "open"} · o open in Jira · r refresh · esc close`;
    return v_flex().id("jira").size_full().p(16).gap(10).bg(t.surface).text_size(13)
      .track_focus(this.handle).on_key_down((e, cx) => this.keys(e, cx))
      .child(h_flex().gap(6).items_center()
        .children(VIEWS.map((view, n) => this.button(`view-${view.id}`, `${n + 1} ${view.label}`,
          (_e, cx) => this.show(view, cx), { selected: view === this.view })))
        .child(div().flex_1())
        .child(this.button("refresh", "Refresh", (_e, cx) => this.load(cx))))
      .when(Boolean(this.error), (el) => el.child(v_flex().gap(4)
        .child(div().text_color(t.blocked).child(this.error))
        .child(div().text_color(t.muted).child("acli must be installed and logged in: acli jira auth login --web"))))
      .child(h_flex().flex_1().min_h(0).items_start()
        // Sizes go on a box outside: the scrollbar wrapper applies them twice.
        .child(div().w("40%").flex_none().h_full().border_r(1).border_color(t.border).child(v_flex().id("issues").size_full().pr(12).overflow_y_scrollbar().track_scroll(this.list)
          .when(this.issues === null, (el) => el.child(div().text_color(t.muted).child("Loading…")))
          .when(this.issues?.length === 0 && !this.error, (el) => el.child(div().text_color(t.muted).child("No issues here.")))
          .children((this.issues ?? []).map((issue) => this.renderIssue(issue, work(issue))))
          .when(this.issues?.length === LIMIT, (el) => el.child(div().py(8).text_color(t.muted).child(`Showing the first ${LIMIT}.`)))))
        .when(Boolean(this.selected), (el) => el.child(div().flex_1().min_w(0).h_full().child(this.renderDetail(work(this.selected))))))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(hint));
  }
}
