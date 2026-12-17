// Jira key chips for the sidebar's space and agent rows. patch-sidebar.sh copies this file and
// lib.js into mods/sheet-side-jira, because a mod can't import another mod's files.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { shared, terminals, theme } from "herdr";
import { keyIn, statusColor } from "./lib.js";

const labelled = (match) => terminals().find((x) => match(x) && x.labels?.["jira.key"])?.labels["jira.key"];

function chip(key) {
  if (!key) return div();
  const t = theme(), issue = shared("jira.issues")?.[key];
  return h_flex().flex_none().gap(4).items_center().px(5).rounded(4).bg(t.raised).text_size(10.5)
    .text_color(issue ? t.foreground : t.dim)
    .child(div().size(6).rounded(3).flex_none().bg(issue ? statusColor(issue.status) : t.dim))
    .child(issue?.blocked ? `🔒 ${key}` : key);
}

export const spaceChip = (w, g) => chip(labelled((x) => x.labels?.["herdr.space"] === w.id) ?? keyIn(g?.branch) ?? keyIn(w.name));
export const agentChip = (a) => chip(labelled((x) => x.address === a.address) ?? keyIn(a.space_name));
