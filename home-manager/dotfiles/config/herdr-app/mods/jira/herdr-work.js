// Herdr's view of an issue's terminals, for the mod. tt builds the same Terms from `hc get`.
import { agents, exec, run, spaces, terminals } from "herdr";
import { cleanupCheck, mentions, workFor } from "./lib.js";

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

// Fails closed: anything that can't be checked is a reason not to remove.
export async function cleanupProblem(folder) {
  try {
    const [status, upstream] = await Promise.all([git(folder, ["status", "--porcelain"]), git(folder, ["rev-parse", "--abbrev-ref", "@{u}"])]);
    if (status.code !== 0) return status.stderr || "git status failed.";
    const count = upstream.code === 0 ? await git(folder, ["rev-list", "--count", "@{u}..HEAD"]) : null;
    const ahead = !count ? 0 : count.code === 0 && count.stdout.trim() ? Number(count.stdout.trim()) : NaN;
    return cleanupCheck({ status: status.stdout, upstream: upstream.code === 0 ? upstream.stdout.trim() : "", ahead });
  } catch (e) { return String(e?.message ?? e); }
}

// claude --continue picks up the worktree's last conversation; with none it exits 1, so start a fresh one.
export function resume(key, space, worktree) {
  const argv = ["sh", "-c", "claude --continue || exec claude"];
  if (space) { run("space.select", { id: space.id }); run("tab.new", { space: space.id, folder: space.folder, argv, name: key }); }
  else run("space.new", { folder: worktree, tab: key, argv });
}
