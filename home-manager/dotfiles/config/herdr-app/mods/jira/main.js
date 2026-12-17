// Jira issues through Atlassian's CLI (acli), which holds the login. Starting an
// issue makes a worktree from develop and a space with Claude Code on it.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextView } from "gpui-base";
import { agents, appHome, checking, closeOverlay, exec, home, notify, panes, pickFolder, props, readTextFile, run, spaces, theme, window } from "herdr";
import { IN_PROGRESS, READY, VIEWS, branchFor, byStatus, failure, isPullRequest, mentions, movesFor, parseDetail, parseIssues, prComment, statusColor, taskFor } from "./lib.js";

const LIMIT = 50;
const REFRESH_MS = 120_000;

const message = (error) => String(error?.message ?? error);

async function git(cwd, args, timeout) {
  const r = await exec("git", args, { cwd, timeout });
  return { ok: r.code === 0, out: r.stdout.trim(), err: (r.stderr || r.stdout).trim() };
}

async function mainCheckout(folder) {
  const r = await git(folder, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  return r.ok ? r.out.replace(/\/\.git$/, "") : null;
}

async function worktreeRoot() {
  const raw = await readTextFile(`${appHome()}/settings.json`);
  const directory = JSON.parse(raw ?? "{}").worktrees?.directory ?? "~/.herdr/worktrees";
  return directory.replace(/^~(?=\/|$)/, home()).replace(/\/+$/, "");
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
  const args = exists ? [path, branch] : ["--no-track", "-b", branch, path, await baseBranch(repo)];
  const added = await git(repo, ["worktree", "add", ...args], 600_000);
  if (!added.ok) throw new Error(added.err || "git worktree add failed.");
  return path;
}

async function acli(args) {
  const error = failure(await exec("acli", args));
  if (error) throw new Error(error);
}

async function fetchDetail(key) {
  return parseDetail(await exec("acli", ["jira", "workitem", "view", key,
    "--fields", "issuetype,priority,status,summary,description,comment,assignee,updated", "--json"]));
}

// Throws if the issue did not move. Returns what failed after it moved.
async function moveIssue({ key, status }, move, { pr, assignMe }) {
  const now = (await fetchDetail(key)).status;
  if (now !== status) throw new Error(`${key} is already in ${now}, so nothing was changed.`);
  await acli(["jira", "workitem", "transition", "--key", key, "--status", move.to, "--yes"]);
  const after = (await fetchDetail(key)).status;
  if (after !== move.to) throw new Error(`Jira left ${key} in ${after}.`);
  const problems = [];
  const step = async (what, args) => {
    try { await acli(["jira", "workitem", ...args]); } catch (e) { problems.push(`Moved to ${move.to}, but could not ${what}: ${message(e)}`); }
  };
  if (move.pr) await step("comment the PR link", ["comment", "create", "--key", key, "--body", prComment(pr)]);
  if (move.assign === "nobody") await step("remove the assignee", ["assign", "--key", key, "--remove-assignee", "--yes"]);
  if (move.assign === "me" || (move.assign === "choose" && assignMe)) await step("assign it to you", ["assign", "--key", key, "--assignee", "@me", "--yes"]);
  return problems;
}

export default class Jira extends View {
  init(_props, cx) {
    this.view = VIEWS[0];
    this.issues = null; // null: loading
    this.error = "";
    this.selected = null; // the issue shown on the right
    this.detail = null; // null: loading
    this.detailError = "";
    this.moving = null; // { issue, move } while a status change waits for confirmation
    this.moveBusy = false;
    this.pr = InputState.new({ value: "", placeholder: "https://github.com/<owner>/<repo>/pull/<number>" });
    this.repos = [];
    this.starting = null; // the issue whose start form is open
    this.busy = false;
    this.branch = InputState.new({ value: "", placeholder: "branch name" });
    if (checking()) return;
    this.load(cx);
    cx.timer.every(REFRESH_MS, (cx) => { if (window()?.visible) this.load(cx); });
  }

  load(cx) {
    const view = this.view;
    cx.spawn(async (cx) => {
      let issues = [], error = "";
      try {
        issues = byStatus(parseIssues(await exec("acli", ["jira", "workitem", "search", "--jql", view.jql,
          "--fields", "issuetype,key,priority,status,summary", "--limit", String(LIMIT), "--json"])));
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
    this.detailError = "";
    if (!this.busy) this.starting = null;
    if (!this.moveBusy) this.moving = null;
    this.loadDetail(cx);
    cx.notify();
  }

  loadDetail(cx) {
    const { key } = this.selected;
    cx.spawn(async (cx) => {
      let detail = null, error = "";
      try {
        detail = await fetchDetail(key);
      } catch (e) { error = message(e); }
      if (key !== this.selected?.key) return; // another issue was picked meanwhile
      this.detail = detail ?? this.detail;
      this.detailError = error;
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
    this.branch.set_value(branchFor(issue));
    cx.notify();
    cx.spawn(async (cx) => {
      const local = new Set(spaces().filter((s) => !s.machine).flatMap((s) => s.tabs.map((tab) => tab.id)));
      const folders = new Set(panes().filter((p) => local.has(p.tab) && p.cwd).map((p) => p.cwd));
      const last = localStorage.getItem("repo");
      const found = await Promise.all([...(last ? [last] : []), ...folders].map((f) => mainCheckout(f).catch(() => null)));
      this.repos = [...new Set([...found.filter(Boolean), ...this.repos])];
      this.repo ??= this.repos[0];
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
        if (move) await this.moveToInProgress(issue);
        if (props()?.overlay) closeOverlay(props().overlay);
        else this.load(cx);
      } catch (e) { this.startError = message(e); }
      this.busy = false;
      cx.notify();
    });
  }

  // The agent is already running, so a failure here is a toast, not a failed start.
  async moveToInProgress(issue) {
    try { this.warn(issue, await moveIssue(issue, { to: IN_PROGRESS, assign: "me" }, {})); }
    catch (e) { this.warn(issue, [message(e)]); }
  }

  warn({ key }, problems) {
    if (problems.length) notify({ title: `${key} was not fully updated in Jira`, body: problems.join("\n"), level: "error" });
  }

  openMove(issue, move, cx) {
    this.moving = { issue, move };
    this.moveError = "";
    this.assignMe = true;
    this.pr.set_value("");
    cx.notify();
    if (!move.pr) return;
    const { moving } = this;
    cx.spawn(async (cx) => {
      const r = await exec("gh", ["search", "prs", issue.key, "--match", "title", "--author", "@me", "--state", "open", "--json", "url", "--limit", "1"]).catch(() => null);
      const url = r?.code === 0 && JSON.parse(r.stdout)[0]?.url;
      if (url && this.moving === moving && !this.pr.value()) this.pr.set_value(url);
      cx.notify();
    });
  }

  confirmMove(cx) {
    if (this.moveBusy) return;
    const { issue, move } = this.moving, pr = this.pr.value().trim();
    if (move.pr && !isPullRequest(pr)) {
      this.moveError = "Paste the link to the pull request: https://github.com/<owner>/<repo>/pull/<number>";
      cx.notify();
      return;
    }
    this.moveBusy = true;
    this.moveError = "";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        this.warn(issue, await moveIssue(issue, move, { pr, assignMe: this.assignMe }));
        this.moving = null;
      } catch (e) { this.moveError = message(e); }
      this.moveBusy = false;
      this.load(cx);
      cx.notify();
    });
  }

  browser({ key }, cx) {
    cx.spawn(async () => {
      try { await acli(["jira", "workitem", "view", key, "--web"]); }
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
    return v_flex().gap(8).p(10).rounded(6).bg(t.raised)
      .child(h_flex().gap(6).flex_wrap().items_center()
        .child(div().text_color(t.muted).child("Repository"))
        .children(this.repos.map((repo) => this.button(`repo-${repo}`, repo.split("/").at(-1),
          (_e, cx) => { this.repo = repo; cx.notify(); }, { selected: repo === this.repo })))
        .child(this.button("browse", "Other…", (_e, cx) => this.browse(cx))))
      .child(Input.new(this.branch).h(30).px(8).items_center().rounded(6).border(1)
        .border_color(t.input).bg(t.background).text_color(t.foreground))
      .when(issue.status === READY, (el) => el.child(h_flex().child(this.button("move",
        `${this.move ? "☑" : "☐"} Assign to me and move to ${IN_PROGRESS}`,
        (_e, cx) => { this.move = !this.move; cx.notify(); }, { selected: this.move }))))
      .when(Boolean(this.startError), (el) => el.child(div().text_color(t.blocked).child(this.startError)))
      .child(h_flex().gap(6)
        .child(this.button("go", this.busy ? "Starting…" : this.repo ? "Start Claude" : "Choose a repository first",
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
      .when(move.assign === "choose", (el) => el.child(h_flex().child(this.button("assign-me",
        `${this.assignMe ? "☑" : "☐"} I'm the developer: assign it to me`,
        (_e, cx) => { this.assignMe = !this.assignMe; cx.notify(); }, { selected: this.assignMe }))))
      .when(Boolean(move.pr), (el) => el.child(line("Comment with a link to the pull request:"))
        .child(Input.new(this.pr).h(30).px(8).items_center().rounded(6).border(1)
          .border_color(t.input).bg(t.background).text_color(t.foreground)))
      .when(Boolean(this.moveError), (el) => el.child(div().text_color(t.blocked).child(this.moveError)))
      .child(h_flex().gap(6)
        .child(this.button("move-go", this.moveBusy ? "Moving…" : `Move to ${move.to}`, (_e, cx) => this.confirmMove(cx), { primary: !this.moveBusy }))
        .child(this.button("move-cancel", "Cancel", (_e, cx) => { if (!this.moveBusy) this.moving = null; cx.notify(); })));
  }

  badge(status) {
    return div().flex_none().px(8).py(2).rounded(5).bg(statusColor(status)).text_color("#18181b")
      .text_size(12).font_weight(700).child(status || "No status");
  }

  renderIssue(issue, { agent }) {
    const t = theme();
    return v_flex().id(`issue-${issue.key}`).flex_none().gap(4).px(8).py(8).rounded(6).cursor_pointer()
      .border_b(1).border_color(t.border)
      .when(this.selected?.key === issue.key, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.select(issue, cx))
      .child(h_flex().gap(8).items_center()
        .child(this.badge(issue.status))
        .child(div().text_color(t.accent).child(issue.key))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted)
          .child([issue.type, issue.priority].filter(Boolean).join(" · ")))
        .when(Boolean(agent), (el) => el.child(div().text_color(t[agent.status] ?? t.unknown).child(`agent ${agent.status}`))))
      .child(div().text_color(t.foreground).child(issue.summary));
  }

  renderDetail({ space, agent }) {
    const t = theme(), { detail } = this, issue = detail ?? this.selected;
    const go = () => {
      if (agent) run("agent.focus", { terminal: agent.address });
      else run("space.select", { id: space.id });
      if (props()?.overlay) closeOverlay(props().overlay);
    };
    const text = (id, markdown) => TextView.markdown(id, markdown).raw_html(false).selectable(true);
    return v_flex().id(`detail-${issue.key}`).size_full().gap(12).pl(16).pr(12).overflow_y_scrollbar()
      .child(h_flex().gap(8).items_center()
        .child(this.badge(issue.status))
        .child(div().flex_1())
        .child(this.button("browser", "Open in Jira", (_e, cx) => this.browser(issue, cx)))
        .child(space
          ? this.button("goto", agent ? "Go to agent" : "Go to space", go, { primary: true })
          : this.button("start", "Start", (_e, cx) => { if (!this.busy) this.open(issue, cx); }, { primary: true })))
      .child(div().text_size(18).font_weight(700).text_color(t.foreground).child(`${issue.key}  ${issue.summary}`))
      .child(div().text_color(t.muted).child([issue.type, issue.priority,
        detail && (detail.assignee || "Unassigned"), detail && `updated ${detail.updated}`].filter(Boolean).join(" · ")))
      .when(Boolean(detail) && movesFor(issue).length > 0 && this.moving?.issue.key !== issue.key, (el) => el.child(h_flex().gap(6).items_center()
        .child(div().text_color(t.muted).child("Move to"))
        .children(movesFor(issue).map((move) => this.button(`move-${move.to}`, `${move.back ? "←" : "→"} ${move.to}`,
          (_e, cx) => { if (!this.moveBusy) this.openMove(issue, move, cx); })))))
      .when(this.moving?.issue.key === issue.key, (el) => el.child(this.renderMove(this.moving)))
      .when(this.starting?.key === issue.key, (el) => el.child(this.renderStart(issue)))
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
    const t = theme();
    const spaceList = spaces(), agentList = agents();
    const work = ({ key }) => {
      const space = spaceList.find((s) => mentions(s.branch, key) || mentions(s.name, key));
      return { space, agent: space && agentList.find((a) => a.space === space.id) };
    };
    return v_flex().size_full().p(16).gap(10).bg(t.surface).text_size(13)
      .child(h_flex().gap(6).items_center()
        .children(VIEWS.map((view) => this.button(`view-${view.id}`, view.label,
          (_e, cx) => this.show(view, cx), { selected: view === this.view })))
        .child(div().flex_1())
        .child(this.button("refresh", "Refresh", (_e, cx) => this.load(cx))))
      .when(Boolean(this.error), (el) => el.child(v_flex().gap(4)
        .child(div().text_color(t.blocked).child(this.error))
        .child(div().text_color(t.muted).child("acli must be installed and logged in: acli jira auth login --web"))))
      .child(h_flex().flex_1().min_h(0).items_start()
        // Sizes go on a box outside: the scrollbar wrapper applies them twice.
        .child(div().w("40%").flex_none().h_full().border_r(1).border_color(t.border).child(v_flex().id("issues").size_full().pr(12).overflow_y_scrollbar()
          .when(this.issues === null, (el) => el.child(div().text_color(t.muted).child("Loading…")))
          .when(this.issues?.length === 0 && !this.error, (el) => el.child(div().text_color(t.muted).child("No issues here.")))
          .children((this.issues ?? []).map((issue) => this.renderIssue(issue, work(issue))))
          .when(this.issues?.length === LIMIT, (el) => el.child(div().py(8).text_color(t.muted).child(`Showing the first ${LIMIT}.`)))))
        .when(Boolean(this.selected), (el) => el.child(div().flex_1().min_w(0).h_full().child(this.renderDetail(work(this.selected))))));
  }
}
