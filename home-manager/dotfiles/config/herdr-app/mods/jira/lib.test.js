import test from "node:test";
import assert from "node:assert/strict";
import { parseIssues, parseDetail, byStatus, toMarkdown, branchFor, mentions, movesFor, isPullRequest, prComment } from "./lib.js";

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

test("only a pull request link is commented", () => {
  const url = "https://github.com/example/repo/pull/12";
  assert.ok(isPullRequest(url));
  for (const bad of ["", "https://github.com/example/repo", `${url} x`, "https://example.org/a/b/pull/1"]) assert.ok(!isPullRequest(bad));
  assert.equal(toMarkdown(JSON.parse(prComment(url))), `PR: ${url}`);
});
