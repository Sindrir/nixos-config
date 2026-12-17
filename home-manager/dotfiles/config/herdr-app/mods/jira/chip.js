// Jira key chips for the sidebar's space and agent rows. patch-sidebar.sh copies this file and
// lib.js into mods/sheet-side-jira, because a mod can't import another mod's files.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, shared, terminals, theme } from "herdr";
import { keyIn, statusColor, workFor } from "./lib.js";

// Same Terms as herdr-work.js (the sidebar copy can't import it).
function terms() {
  const by = new Map(agents().map((a) => [a.address, a]));
  return terminals().filter((t) => t.state !== "finished").map((t) => ({ address: t.address, parent: t.parent ?? null, key: t.labels?.["jira.key"] ?? null,
    created: t.created_ms ?? 0, status: by.get(t.address)?.status ?? null, space: by.get(t.address)?.space ?? t.labels?.["herdr.space"] ?? null }));
}

// role: "lead", "helper" (dimmed) or "warn" (another lead works on the same issue).
function chip(key, role = "lead") {
  if (!key) return div();
  const t = theme(), issue = shared("jira.issues")?.[key];
  return h_flex().flex_none().gap(4).items_center().px(5).rounded(4).bg(t.raised).text_size(10.5)
    .text_color(issue ? t.foreground : t.dim).when(role === "helper", (el) => el.opacity(0.55))
    .child(div().size(6).rounded(3).flex_none().bg(issue ? statusColor(issue.status) : t.dim))
    .child(`${role === "warn" ? "⚠ " : ""}${issue?.blocked ? "🔒 " : ""}${key}`);
}

// The terminal's own label, else the nearest labelled ancestor (an unlabelled helper).
function roleOf(address) {
  const all = terms(), by = new Map(all.map((t) => [t.address, t]));
  for (let p = by.get(address), n = 0; p && n < 64; p = by.get(p.parent), n++) {
    if (!p.key) continue;
    const w = workFor(p.key, all);
    const warn = w.otherLeads.length > 0 && (w.lead?.address === address || w.otherLeads.some((o) => o.address === address));
    return { key: p.key, role: warn ? "warn" : w.lead?.address === address ? "lead" : "helper" };
  }
  return null;
}

export function spaceChip(w, g) {
  const key = terminals().find((x) => x.labels?.["herdr.space"] === w.id && x.labels?.["jira.key"])?.labels["jira.key"] ?? keyIn(g?.branch) ?? keyIn(w.name);
  return chip(key, key && workFor(key, terms()).otherLeads.length ? "warn" : "lead");
}

export function agentChip(a) {
  const found = roleOf(a.address);
  return found ? chip(found.key, found.role) : chip(keyIn(a.space_name));
}
