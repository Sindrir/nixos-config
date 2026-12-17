// Herdr's view of an issue's terminals, for the mod. tt builds the same Terms from `hc get`.
import { agents, exec, run, spaces, terminals } from "herdr";
import { mentions, workFor } from "./lib.js";

export function liveTerms() {
  const status = new Map(agents().map((a) => [a.address, a]));
  return terminals().filter((t) => t.state !== "finished").map((t) => ({
    address: t.address, parent: t.parent ?? null, key: t.labels?.["jira.key"] ?? null, created: t.created_ms ?? 0,
    status: status.get(t.address)?.status ?? null, space: status.get(t.address)?.space ?? t.labels?.["herdr.space"] ?? null,
  }));
}
export const spaceList = () => spaces().map((s) => ({ id: s.id, name: s.name, branch: s.branch, folder: s.folder }));
export const work = (key) => workFor(key, liveTerms(), spaceList());

const git = (dir, args) => exec("git", ["-C", dir, ...args]);

// A worktree of the repo whose branch has the key, else null.
export async function worktreeFor(key, repo) {
  if (!repo) return null;
  const r = await git(repo, ["worktree", "list", "--porcelain"]);
  if (r.code !== 0) return null;
  for (const block of r.stdout.split("\n\n")) {
    const path = block.match(/^worktree (.+)$/m)?.[1], branch = block.match(/^branch refs\/heads\/(.+)$/m)?.[1];
    if (path && mentions(branch, key)) return path;
  }
  return null;
}

// What the cleanup dialog shows and checks. Fails closed: unreadable git state throws, a failed count is NaN.
export async function cleanupFacts(folder) {
  const [status, upstream, branch, common] = await Promise.all([
    git(folder, ["status", "--porcelain"]), git(folder, ["rev-parse", "--abbrev-ref", "@{u}"]),
    git(folder, ["rev-parse", "--abbrev-ref", "HEAD"]), git(folder, ["rev-parse", "--path-format=absolute", "--git-common-dir"])]);
  if (status.code !== 0) throw new Error(status.stderr.trim() || `${folder} is not a git worktree.`);
  const count = upstream.code === 0 ? await git(folder, ["rev-list", "--count", "@{u}..HEAD"]) : null;
  return {
    status: status.stdout, branch: branch.stdout.trim(), main: common.stdout.trim().replace(/\/\.git$/, ""),
    upstream: upstream.code === 0 ? upstream.stdout.trim() : "",
    ahead: !count ? 0 : count.code === 0 && count.stdout.trim() ? Number(count.stdout.trim()) : NaN,
  };
}

// Worktree first: if git refuses, the space and its agent stay as they were. The branch is kept.
export async function removeWorktree(folder, main, spaceId) {
  const r = await git(main, ["worktree", "remove", folder]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || "git worktree remove failed.");
  if (spaceId) run("space.close", { id: spaceId, confirmed: true });
}

// claude --continue picks up the worktree's last conversation; with none it exits 1, so start a fresh one.
export function resume(key, space, worktree) {
  const argv = ["sh", "-c", "claude --continue || exec claude"];
  if (space) { run("space.select", { id: space.id }); run("tab.new", { space: space.id, folder: space.folder, argv, name: key }); }
  else run("space.new", { folder: worktree, tab: key, argv });
}
