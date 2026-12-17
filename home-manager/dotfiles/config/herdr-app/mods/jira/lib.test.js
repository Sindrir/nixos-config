import test from "node:test";
import assert from "node:assert/strict";
import { parseIssues, parseDetail, byStatus, toMarkdown, branchFor, mentions, movesFor, findMove, resolvesBlock, ownership, keyIn, asKey, parseArgs, linkArgs, searchJql, groupMine, JQL, VIEWS } from "./lib.js";

const ok = (stdout) => ({ code: 0, stdout, stderr: "" });

test("parses issues, also after leading text", () => {
  const row = { key: "TT-1", fields: { summary: "S", status: { name: "QA" }, issuetype: { name: "Bug" }, priority: null } };
  const want = [{ key: "TT-1", summary: "S", status: "QA", type: "Bug", priority: "" }];
  assert.deepEqual(parseIssues(ok(JSON.stringify([row]))), want);
  assert.deepEqual(parseIssues(ok(`note\n${JSON.stringify({ issues: [row] })}`)), want);
  assert.deepEqual(parseIssues(ok("")), []);
});

test("an error printed with exit code 0 is still an error", () => {
  assert.throws(() => parseIssues(ok("✗ Error: unauthorized: log in")), /^Error: unauthorized: log in$/);
  assert.throws(() => parseIssues({ code: 1, stdout: "", stderr: "boom" }), /boom/);
});

test("branch names follow the team format", () => {
  assert.equal(branchFor({ key: "TT-2321", type: "Brukerhistorie", summary: "Støtte for PDF-validering på é" }), "feat/stotte-for-pdf-validering-pa-e-TT-2321");
  assert.equal(branchFor({ key: "TT-1", type: "Bug", summary: "!!" }), "fix/TT-1");
});

test("keys match whole", () => {
  assert.ok(mentions("feat/x-TT-12", "TT-12"));
  assert.ok(!mentions("feat/x-TT-123", "TT-12"));
  assert.ok(!mentions(null, "TT-12"));
});

test("issues are sorted by stage, unknown statuses last, otherwise in Jira's order", () => {
  const issues = ["Innsikt", "QA", "Klar for utvikling", "Under utvikling", "QA"].map((status, key) => ({ key, status }));
  assert.deepEqual(byStatus(issues).map((i) => i.key), [3, 1, 4, 2, 0]);
});

const text = (value, ...marks) => ({ type: "text", text: value, marks: marks.map((m) => (typeof m === "string" ? { type: m } : m)) });
const node = (type, ...content) => ({ type, content });
const p = (...content) => node("paragraph", ...content);
const md = (...content) => toMarkdown(node("doc", ...content));

test("Jira text becomes Markdown", () => {
  assert.equal(toMarkdown(null), "");
  assert.equal(md({ ...node("heading", text("Hi")), attrs: { level: 2 } }, p(text("a "), text("b ", "strong"), text("c`d", "code"))), "## Hi\n\na **b** ``c`d``");
  assert.equal(md(node("bulletList", node("listItem", p(text("a")), node("bulletList", node("listItem", p(text("b")))))), node("orderedList", node("listItem", p(text("c")), p(text("d"))))), "- a\n  - b\n\n1. c\n\n   d");
  assert.equal(md(node("table", node("tableRow", node("tableHeader", p(text("h|")))), node("tableRow", node("tableCell", p(text("a|b", "code")), p(text("c")))))), "| h\\| |\n| --- |\n| `a\\|b` c |");
  assert.equal(md({ ...node("codeBlock", { type: "text", text: "x\ny" }), attrs: { language: "kotlin" } }), "```kotlin\nx\ny\n```");
  assert.equal(md(node("taskList", { ...node("taskItem", text("t")), attrs: { state: "DONE" } })), "- ☑ t");
});

test("plain Jira text can't turn into formatting, images or HTML", () => {
  assert.equal(md(p(text("- ![x](y) <b> snake_case"))), "\\- !\\[x\\](y) \\<b\\> snake\\_case");
  assert.equal(md(p(text("a\n- b"))), "a\\\n\\- b");
  assert.equal(md(p(text("see https://example.org/a_b now_"))), "see https://example.org/a_b now\\_");
  assert.equal(md(p(text("docs", { type: "link", attrs: { href: "https://example.org/a>b" } }))), "[docs](<https://example.org/a%3Eb>)");
});

test("detail has newest comment first and survives empty fields", () => {
  const comment = (id, created) => ({ id, created, author: { displayName: "Test Person" }, body: node("doc", p(text(id))) });
  const fields = { summary: "S", status: { name: "QA" }, description: null, assignee: null, updated: "2026-01-02T03:04:05.000+0100",
    comment: { total: 2, comments: [comment("old", "2026-01-01T10:00:00.000+0100"), comment("new", "2026-01-02T10:00:00.000+0100")] } };
  const detail = parseDetail(ok(JSON.stringify({ key: "TT-1", fields })));
  assert.deepEqual(detail.comments.map((c) => [c.body, c.created]), [["new", "2026-01-02 10:00"], ["old", "2026-01-01 10:00"]]);
  assert.equal(detail.description, "");
  assert.equal(detail.updated, "2026-01-02 03:04");
});

test("moves follow the team's Jira flow, one step at a time", () => {
  const walk = (type, status) => {
    const path = [status];
    for (let next; (next = movesFor({ type, status: path.at(-1) }).find((m) => !m.back));) path.push(next.to);
    return path;
  };
  assert.deepEqual(walk("Bug", "Klar for utvikling"),
    ["Klar for utvikling", "Under utvikling", "Kodegjennomgang", "Klar for stage-miljø", "QA", "Klar for produksjon", "Ferdig"]);
  assert.deepEqual(walk("Brann", "Under utvikling"), ["Under utvikling", "QA", "Ferdig"]);
  assert.deepEqual(walk("Epic", "Til utføring"), ["Til utføring", "I gang", "Ferdig"]);
  const back = (status) => movesFor({ type: "Teknisk", status }).filter((m) => m.back).map((m) => m.to);
  assert.deepEqual(["Under utvikling", "Kodegjennomgang", "Klar for stage-miljø", "QA", "Klar for produksjon"].map(back),
    [["Klar for utvikling"], ["Under utvikling"], ["Under utvikling"], ["Klar for utvikling"], []]);
  assert.deepEqual(movesFor({ type: "Undersøk", status: "Under utvikling" }), []);
});

test("automated moves are marked and refused; manual ones are found", () => {
  const review = movesFor({ type: "Bug", status: "Under utvikling" }).find((m) => m.to === "Kodegjennomgang");
  assert.match(review.auto, /PR is opened/);
  assert.throws(() => findMove({ key: "TT-1", type: "Bug", status: "Under utvikling" }, "kodegjennomgang"), /TT-1: Kodegjennomgang happens when the PR is opened/);
  assert.throws(() => findMove({ key: "TT-1", type: "Bug", status: "QA" }, "Ferdig"), /can't go from QA to Ferdig\. Possible: Klar for produksjon, Klar for utvikling/);
  assert.deepEqual(findMove({ key: "TT-1", type: "Teknisk", status: "QA" }, "klar for produksjon"), { to: "Klar for produksjon" });
  assert.throws(() => findMove({ key: "TT-1", type: "Undersøk", status: "QA" }, "Ferdig"), /none \(move it in Jira\)/);
});

test("a blocker is resolved once merged", () => {
  for (const status of ["Klar for stage-miljø", "QA", "Klar for produksjon"]) assert.ok(resolvesBlock({ status, statusCategory: "indeterminate" }));
  assert.ok(resolvesBlock({ status: "Ferdig", statusCategory: "done" }));
  assert.ok(!resolvesBlock({ status: "Kodegjennomgang", statusCategory: "indeterminate" }));
  assert.ok(!resolvesBlock({ status: "I gang", statusCategory: "indeterminate" }));
});

test("ownership is mine, unowned or someone else's", () => {
  assert.equal(ownership({ assignee: "", owners: [] }, true), "mine");
  assert.equal(ownership({ assignee: "", owners: [] }, false), "unowned");
  assert.equal(ownership({ assignee: "Test Person", owners: [] }, false), "other");
  assert.equal(ownership({ assignee: "", owners: ["Test Person"] }, false), "other");
});

test("keys are found in branches of any project and validated", () => {
  assert.equal(keyIn("feat/x-TT-12"), "TT-12");
  assert.equal(keyIn("fix/thing-TTKV-16"), "TTKV-16");
  assert.equal(keyIn("main"), null);
  assert.equal(keyIn(undefined), null);
  assert.equal(asKey("ttkv-16"), "TTKV-16");
  assert.throws(() => asKey("TT-"), /not a Jira key/);
  assert.throws(() => asKey(undefined), /not a Jira key/);
});

test("--other only counts as the first argument", () => {
  assert.deepEqual(parseArgs(["--other", "comment", "TT-1", "hi"]), { other: true, command: "comment", args: ["TT-1", "hi"], flags: {} });
  assert.throws(() => parseArgs(["comment", "--other", "TT-1", "hi"]), /--other must come first/);
  assert.deepEqual(parseArgs(["create", "--type", "Bug", "--summary", "S"]), { other: false, command: "create", args: [], flags: { type: "Bug", summary: "S" } });
  assert.throws(() => parseArgs(["create", "--type"]), /--type needs a value/);
  assert.equal(parseArgs([]).command, "help");
});

test("links point the right way", () => {
  assert.deepEqual(linkArgs("blocks", "TT-1", "TT-2"), ["TT-1", "TT-2", "Blocks"]);
  assert.deepEqual(linkArgs("blocked-by", "TT-1", "TT-2"), ["TT-2", "TT-1", "Blocks"]);
  assert.deepEqual(linkArgs("relates", "TT-1", "TT-2"), ["TT-1", "TT-2", "Relates"]);
  assert.deepEqual(linkArgs("duplicates", "TT-1", "TT-2"), ["TT-1", "TT-2", "Duplicate"]);
  assert.throws(() => linkArgs("fixes", "TT-1", "TT-2"), /one of: blocks, blocked-by, relates, duplicates/);
});

test("search takes words or JQL", () => {
  assert.equal(searchJql('pdf "validering"'), 'project = TT AND text ~ "pdf \\"validering\\"" ORDER BY updated DESC');
  assert.equal(searchJql("status = QA"), "status = QA");
});

test("no key list means no query", () => {
  assert.equal(JQL.changed([]), null);
  assert.equal(JQL.resolved([]), null);
  assert.equal(JQL.changed(["TT-1", "TT-2"]), "key IN (TT-1, TT-2) AND updated >= -5m");
  assert.match(JQL.mine, /^\(assignee = currentUser\(\) OR "Ansvarlig utvikler" = currentUser\(\)\) AND statusCategory != Done/);
  assert.deepEqual(VIEWS.map((v) => v.id), ["mine", "ready", "review", "ownerless", "release"]);
});

test("my issues fall into groups, stuck and blocked ones apart", () => {
  const i = (key, status) => ({ key, status });
  const mine = [i("TT-1", "Under utvikling"), i("TT-2", "Kodegjennomgang"), i("TT-3", "QA"), i("TT-4", "Klar for stage-miljø"), i("TT-5", "Under utvikling"), i("TT-6", "Klar for utvikling")];
  const g = groupMine(mine, { stuck: [i("TT-2", "Kodegjennomgang")], blocked: new Set(["TT-5"]) });
  assert.deepEqual(g.working.map((x) => x.key), ["TT-1", "TT-6"]);
  assert.deepEqual(g.yourMove.map((x) => x.key), ["TT-3"]);
  assert.deepEqual(g.stuck.map((x) => x.key), ["TT-2", "TT-5"]);
  assert.equal(g.stage, 1);
});
