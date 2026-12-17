// Claude Code's prompt cache per session: a sidebar list, soonest expiry first,
// and (props.part "header") the pane header with a warning.
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, props, run, terminals, theme } from "herdr";
import { cacheState, parseCache } from "./cache.js";
import { Pane } from "./pane.js";

export default class ClaudeCache extends Pane {
  init(_props, cx) {
    super.init();
    cx.timer.every(15_000, (cx) => cx.notify());
  }

  render() {
    return props()?.part === "header" ? super.render() : this.list();
  }

  list() {
    const t = theme();
    const color = { ok: t.muted, warn: t.working, alarm: t.blocked, expired: t.dim };
    const labels = new Map(terminals().map((x) => [x.address, x.labels?.["claude.cache"]]));
    const rows = agents()
      .map((agent) => ({ agent, cache: parseCache(labels.get(agent.address)) }))
      .filter(({ cache }) => cache)
      .map((row) => ({ ...row, state: cacheState(row.cache, Date.now()) }))
      // Expired ones last: there is nothing left to save.
      .sort((a, b) => (a.state.level === "expired") - (b.state.level === "expired") || a.cache.expiresAt - b.cache.expiresAt);
    return v_flex().size_full().bg(t.chrome).text_size(12.5)
      .child(div().px(16).py(8).flex_none().text_size(11.5).font_medium().text_color(t.dim).child("Claude cache"))
      .child(v_flex().id("cache-list").flex_1().min_h(0).px(8).overflow_y_scrollbar()
        .when(rows.length === 0, (el) => el.child(div().px(8).text_color(t.dim).child("No session with a large cache.")))
        .children(rows.map(({ agent, cache, state }) => h_flex().id(`cache-${agent.address}`)
          .px(8).py(5).gap(8).items_center().rounded(6).cursor_pointer()
          .when(state.level === "warn" || state.level === "alarm", (el) => el.bg(color[state.level] + "26"))
          .hover((s) => s.bg(t.hover))
          .on_click(() => run("agent.focus", { terminal: agent.address }))
          .child(div().flex_1().min_w(0).truncate().text_color(agent.focused ? t.foreground : t.muted)
            .child(agent.pane_name || agent.title || agent.space_name))
          .child(div().flex_none().text_color(cache.context === "alarm" ? t.blocked : cache.context === "warn" ? t.working : t.dim)
            .child(`${Math.round(cache.tokens / 1000)}k`))
          .child(div().flex_none().font_semibold().text_color(color[state.level]).child(state.text)))));
  }
}
