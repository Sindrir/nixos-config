import { expect, mock, test } from 'claude-code/testing'

const BAND = { plugin: 'context-alarm', component: 'AbovePrompt', requestId: 'band', surface: 'terminal', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 120, scroll: { offset: 0, bodyRows: 10 }, view: {} } } as const
const STATUS = { plugin: 'context-alarm', component: 'StatusLine', requestId: 'status', surface: 'terminal', props: { text: null, isManaged: false, isWorking: false, maxRows: 5, columns: 45 } } as const
const MIN = 60_000

test('warns before the cache expires, once per level, and clears after a request', async ($, on) => {
  const clock = mock.clock(on)
  const sent: string[] = []
  let expiresAt = 60 * MIN
  let tokens = 100_000
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: '/work/demo' }))
  on('session.usage', () => ({ value: { startedAt: 0, rateLimits: [], context: { tokens, window: 1_000_000 }, promptCache: { isWarm: true, ttl: '1h', expiresAt, recacheTokens: tokens } } }))
  const labels: string[] = []
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('process.run', (_, e) => {
    if (e.argv[0] === 'sh') labels.push(e.argv[4] ?? '')
    else sent.push(`${e.argv[4]}|${e.argv[6]}`)
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  await $.session.start({ cwd: '/work/demo', surface: 'terminal', isInteractive: true })
  const status = async () => {
    const ui = await $.ui.mount(STATUS)
    const text = (await ui.find({ type: 'Text', text: /ctx/ }))?.text ?? ''
    await ui.unmount()
    return text
  }
  const band = async () => {
    const ui = await $.ui.mount(BAND)
    const text = (await ui.find({ type: 'Text', text: /⚠/ }))?.text ?? ''
    await ui.unmount()
    return text
  }

  await clock.advance(49 * MIN)
  expect(sent.length).toBe(0)
  expect(await status()).toBe('ctx 100k/1000k · cache 11m')
  await clock.advance(2 * MIN)
  expect(await band()).toContain('Cache expires in 9 min (100k tokens)')
  await clock.advance(7 * MIN)
  expect(sent.map(s => s.split('|')[0])).toEqual(['normal', 'critical'])
  await clock.advance(3 * MIN)
  expect(await band()).toContain('Cache expired')
  expect(await status()).toBe('ctx 100k/1000k · cache expired')
  expect(sent.length).toBe(2)

  expiresAt = clock.now() + 60 * MIN
  tokens = 320_000
  await clock.advance(MIN)
  expect(await band()).toContain('Context 320k of 1000k')
  expect(sent.length).toBe(3)

  await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } })
  // Only when it changes, not every tick.
  expect(labels).toEqual(['3600000,3600000,100000,none', `${expiresAt},3600000,320000,alarm`, ''])
})
