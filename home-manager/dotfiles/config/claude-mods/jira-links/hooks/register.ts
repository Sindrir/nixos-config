import type { Register } from 'claude-code'

import { linkify, siteFrom } from './linkify'

// The site comes from acli's login, so none is written here; without acli, replies stay as they are.
export const register: Register = on => {
  let site: string | null = null

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    // Not awaited: acli must not hold up the session's start.
    void $.process.run(['acli', 'jira', 'auth', 'status'])
      .then(r => { site = r.exitCode === 0 ? siteFrom(r.stdout) : null })
      .catch(() => { site = null })
    return result
  })

  // Only the drawing changes: the stored reply and /copy keep the bare key.
  on('ui.render', { component: 'AssistantMessage' }, ($, e, next) =>
    site ? next({ ...e, props: { ...e.props, text: linkify(e.props.text, site) } }) : next(e))
}
