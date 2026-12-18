import { expect, test } from 'claude-code/testing'

import { linkify, siteFrom } from './linkify'

const SITE = 'https://example.atlassian.net'
const ok = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
const MESSAGE = { plugin: 'jira-links', component: 'AssistantMessage', requestId: 'm', surface: 'terminal', props: { text: 'Fixed TT-12.', isFirstOfReply: true } } as const

test('links bare keys, not those in code, links, URLs or branch names', () => {
  expect(linkify('See TT-12 and (TT-3).', SITE)).toBe(`See [TT-12](${SITE}/browse/TT-12) and ([TT-3](${SITE}/browse/TT-3)).`)
  const kept = 'Branch `feat/x-TT-12`, feat/x-TT-12, [TT-12](u), https://x/browse/TT-12, TT-123x, TT-12-fix\n```\nTT-12\n```'
  expect(linkify(kept, SITE)).toBe(kept)
  expect(linkify('TT-1234', SITE)).toBe(`[TT-1234](${SITE}/browse/TT-1234)`)
})

test('reads the site from acli', () => {
  expect(siteFrom('✓ Authenticated\n  Site: example.atlassian.net\n  Email: someone@example.com')).toBe(SITE)
  expect(siteFrom('not logged in')).toBe(null)
})

test('rewrites the reply it draws once acli named the site', async ($, on) => {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.run', () => ok('Site: example.atlassian.net'))
  let drawn = ''
  on('ui.render', (_, e) => { drawn = (e.props as { text: string }).text; return { type: 'Text', props: {}, children: [drawn] } })
  await $.session.start({ cwd: '/work/demo', surface: 'terminal', isInteractive: true })
  await new Promise(r => setTimeout(r, 0))
  const ui = await $.ui.mount(MESSAGE)
  await ui.unmount()
  expect(drawn).toBe(`Fixed [TT-12](${SITE}/browse/TT-12).`)
})
