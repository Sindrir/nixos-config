import test from "node:test";
import assert from "node:assert/strict";
import { jira } from "./jira.js";

const ok = (stdout) => ({ code: 0, stdout, stderr: "" });
const view = (key, status, assignee = null) => ok(JSON.stringify({ key, fields: { summary: "S", status: { name: status }, issuetype: { name: "Teknisk" }, assignee } }));

// Replies are matched on the joined argument list; a function reply gets the call number.
function fake(replies) {
  const calls = [];
  const exec = async (_command, args) => {
    const line = args.join(" ");
    calls.push(line);
    for (const [match, reply] of replies) if (line.includes(match)) return typeof reply === "function" ? reply(calls.filter((c) => c.includes(match)).length) : reply;
    return ok("");
  };
  return { api: jira(exec, async () => {}), calls };
}

test("an acli error printed with exit code 0 fails the write", async () => {
  const { api } = fake([["comment create", ok("✗ Error: you can't comment here")]]);
  await assert.rejects(api.comment("TT-1", "hi"), /you can't comment here/);
});

test("ownership fails closed when the issue can't be read", async () => {
  const { api } = fake([["workitem view", { code: 1, stdout: "", stderr: "network down" }], ["workitem search", ok("[]")]]);
  await assert.rejects(api.ownershipOf("TT-1"), /network down/);
});

test("ownership: unowned, mine, someone else's", async () => {
  const unowned = fake([["workitem view", view("TT-1", "QA")], ["workitem search", ok("[]")]]);
  assert.equal((await unowned.api.ownershipOf("TT-1")).owner, "unowned");
  const mine = fake([["workitem view", view("TT-1", "QA")], ["workitem search", ok(JSON.stringify([{ key: "TT-1", fields: {} }]))]]);
  assert.equal((await mine.api.ownershipOf("TT-1")).owner, "mine");
  const other = fake([["workitem view", view("TT-1", "QA", { displayName: "Test Person" })], ["workitem search", ok("[]")]]);
  assert.equal((await other.api.ownershipOf("TT-1")).owner, "other");
});

test("a move refuses a stale status and re-assigns after automation unassigns", async () => {
  const stale = fake([["workitem view", view("TT-1", "QA")]]);
  await assert.rejects(stale.api.move({ key: "TT-1", status: "Kodegjennomgang" }, { to: "Under utvikling", assign: "me" }), /already in QA/);

  const states = [view("TT-1", "Kodegjennomgang"), view("TT-1", "Under utvikling"), view("TT-1", "Under utvikling", null)];
  const { api, calls } = fake([["workitem view", (n) => states[Math.min(n, states.length) - 1]]]);
  const problems = await api.move({ key: "TT-1", status: "Kodegjennomgang" }, { to: "Under utvikling", assign: "me" });
  assert.deepEqual(problems, []);
  assert.equal(calls.filter((c) => c.startsWith("jira workitem assign")).length, 2);
  assert.ok(calls.includes("jira workitem transition --key TT-1 --status Under utvikling --yes"));
});

test("count reads acli's summary line and create returns the key", async () => {
  const { api, calls } = fake([["--count", ok("✓ Number of work items in the search: 168\n")], ["workitem create", ok('{"id":"1","key":"TT-77"}')]]);
  assert.equal(await api.count("project = TT"), 168);
  assert.equal(await api.create({ type: "Bug", summary: "S" }), "TT-77");
  assert.doesNotMatch(calls.at(-1), /--description/);
  await api.create({ type: "Bug", summary: "S", description: "Steps to reproduce" });
  assert.match(calls.at(-1), /--summary S --description Steps to reproduce --json/);
});

test("link: acli's --out is the issue on the inward side (verified on TT-2784/2785)", async () => {
  const { api, calls } = fake([]);
  await api.link("TT-1", "TT-2", "Blocks"); // TT-1 blocks TT-2
  assert.match(calls[0], /--out TT-2 --in TT-1 --type Blocks/);
});
