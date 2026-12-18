// acli calls shared by the Herdr mod and the tt CLI. `exec(command, args)` is Herdr's or
// Node's and resolves to { code, stdout, stderr }; `sleep(ms)` waits. No Node imports here.
import { JQL, PROJECT, contextOf, failure, ownership, parseDetail, parseIssues, parseJson } from "./lib.js";

const FIELDS = "issuetype,key,priority,status,summary,assignee";
const DETAIL = "issuetype,priority,status,summary,description,comment,assignee,updated,parent,subtasks,issuelinks,customfield_11139";
const SIBLINGS = 20;
const message = (error) => String(error?.message ?? error);

export function jira(exec, sleep) {
  const run = async (args) => {
    const result = await exec("acli", args);
    const error = failure(result);
    if (error) throw new Error(error);
    return result;
  };
  const workitem = (...args) => run(["jira", "workitem", ...args]);
  const search = async (jql, limit = 50) =>
    parseIssues(await exec("acli", ["jira", "workitem", "search", "--jql", jql, "--fields", FIELDS, "--limit", String(limit), "--json"]));
  const count = async (jql) => Number((await workitem("search", "--jql", jql, "--count")).stdout.match(/(\d+)\s*$/)?.[1] ?? 0);
  const view = async (key) => parseDetail(await exec("acli", ["jira", "workitem", "view", key, "--fields", DETAIL, "--json"]));
  const assignMe = (key) => workitem("assign", "--key", key, "--assignee", "@me", "--yes");

  return {
    search, count, view, assignMe,

    // Rejects if either read fails: a write must never treat "unknown" as "unowned".
    async ownershipOf(key) {
      const [detail, mine] = await Promise.all([view(key), search(JQL.mineKey(key), 1)]);
      return { detail, owner: ownership(detail, mine.length > 0) };
    },

    async context(detail) {
      const below = (key) => Promise.all([search(`parent = ${key} ORDER BY rank`, SIBLINGS), count(`parent = ${key}`)]);
      if (detail.type === "Epic") {
        const [children, childTotal] = await below(detail.key);
        return contextOf(detail, { children, childTotal });
      }
      const parent = detail.parent ? await view(detail.parent.key) : null;
      if (parent?.type === "Epic") {
        const [siblings, total] = await below(parent.key);
        return contextOf(detail, { parent, siblings, total });
      }
      return contextOf(detail, { parent, siblings: parent?.subtasks.slice(0, SIBLINGS) ?? [], total: parent?.subtasks.length ?? 0 });
    },

    // shortcut: our account id comes from an issue assigned to us; null when none is, so then every comment counts as someone else's.
    async myAccountId() {
      return (await search("assignee = currentUser() ORDER BY updated DESC", 1))[0]?.assigneeId || null;
    },

    transition: (key, status) => workitem("transition", "--key", key, "--status", status, "--yes"),
    comment: (key, body) => workitem("comment", "create", "--key", key, "--body", body),
    // acli's --out takes the inward side ("is blocked by"), so the flags look swapped.
    link: (outward, inward, type) => workitem("link", "create", "--out", inward, "--in", outward, "--type", type, "--yes"),
    web: (key) => workitem("view", key, "--web"),

    async create({ type, summary, description, parent }) {
      const result = await workitem("create", "--project", PROJECT, "--type", type, "--summary", summary,
        ...(description ? ["--description", description] : []), ...(parent ? ["--parent", parent] : []), "--json");
      const key = parseJson(result)?.key;
      if (!key) throw new Error("acli did not return the new issue's key.");
      return key;
    },

    // Throws if the issue did not move. Returns what failed after it moved.
    async move({ key, status }, move) {
      const now = (await view(key)).status;
      if (now !== status) throw new Error(`${key} is already in ${now}, so nothing was changed.`);
      await workitem("transition", "--key", key, "--status", move.to, "--yes");
      const after = await view(key);
      if (after.status !== move.to) throw new Error(`Jira left ${key} in ${after.status}.`);
      const problems = [];
      const step = async (what, ...args) => {
        try { await workitem(...args); return true; } catch (e) { problems.push(`Moved to ${move.to}, but could not ${what}: ${message(e)}`); return false; }
      };
      if (move.assign === "nobody") await step("remove the assignee", "assign", "--key", key, "--remove-assignee", "--yes");
      if (move.assign === "me" && (await step("assign it to you", "assign", "--key", key, "--assignee", "@me", "--yes"))) {
        // Jira automation unassigns on some moves (e.g. back from review), possibly after our assign.
        await sleep(3000);
        if (!(await view(key)).assignee) await step("assign it to you again after Jira automation removed you", "assign", "--key", key, "--assignee", "@me", "--yes");
      }
      return problems;
    },
  };
}
