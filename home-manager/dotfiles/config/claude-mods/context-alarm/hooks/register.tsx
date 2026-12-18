import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Alarm, Level } from '../types'
import { NONE, cacheAlarm, cacheLabel, contextAlarm, statusText } from './levels'

const TICK_MS = 15_000
const RANK: Record<Level, number> = { none: 0, warn: 1, alarm: 2, expired: 3 }

const alarms = atom({ plugin: 'context-alarm', key: 'alarms' } as const, { cache: NONE, context: NONE, status: '' })

// The band is out of sight when another window or Herdr tab is in front.
async function notify($: EngineInterface, { level, text }: Alarm) {
  const title = `Claude: ${(await $.session.cwd()).split('/').at(-1)}`
  const urgency = level === 'alarm' ? 'critical' : 'normal'
  try {
    await $.process.run(['notify-send', '-a', 'Claude Code', '-u', urgency, title, text])
  } catch {
    await $.ui.notify(text, { title })
  }
}

// Once per level; after expiry there is nothing left to save.
const isWorse = (before: Alarm, after: Alarm) => RANK[after.level] > RANK[before.level] && after.level !== 'expired'

let published = ''

// Labels this session's Herdr terminal, so Herdr can count down in its own window.
async function publish($: EngineInterface, label: string) {
  if (label === published) return
  published = label
  const script = '[ -z "$HC_TERMINAL_ID" ] || hc label "$HC_TERMINAL_ID" "claude.cache=$1"'
  // Herdr is an extra: without it the band and notifications still work.
  await $.process.run(['sh', '-c', script, 'sh', label]).catch(() => undefined)
}

async function check($: EngineInterface) {
  const usage = await $.session.usage()
  const now = await $.clock.now()
  const after = {
    cache: cacheAlarm(usage.promptCache, now),
    context: contextAlarm(usage.context),
    status: statusText(usage.context, usage.promptCache, now),
  }
  await publish($, cacheLabel(usage.promptCache, after.context))
  const before = await read($, alarms)
  // Each write redraws the window.
  if (before.cache.text === after.cache.text && before.context.text === after.context.text && before.status === after.status) return
  await update($, alarms, () => after)
  if (isWorse(before.cache, after.cache)) await notify($, after.cache)
  if (isWorse(before.context, after.context)) await notify($, after.context)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    if (e.isInteractive) $.clock.every(TICK_MS, () => check($))
    return result
  })

  // Also after /clear, where the next tick publishes the new conversation's cache.
  on('session.end', async ($, e, next) => {
    await publish($, '')
    return next(e)
  })

  // Its own row under the prompt: $.ui.status would prefix the mod's name and cut it on a phone.
  on('ui.render', { component: 'StatusLine' }, async ($, e, next) => {
    const { status } = await read($, alarms)
    if (!status || e.props.maxRows === 0) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    const below = await next(e).catch(() => undefined)
    return (
      <Box flexDirection="column">
        {below}
        <Text dimColor wrap="truncate">{status}</Text>
      </Box>
    )
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const { cache, context } = await read($, alarms)
    const shown = [cache, context].filter(a => a.level !== 'none')
    if (e.props.hasSurvey || shown.length === 0) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    // Other mods draw here too; next rejects when nothing is beneath (in tests).
    const below = await next(e).catch(() => undefined)
    return (
      <Box flexDirection="column">
        {shown.map(a => (
          <Text bold inverse={a.level !== 'warn'} color={a.level === 'warn' ? 'warning' : 'error'}>
            {` ⚠ ${a.text} `}
          </Text>
        ))}
        {below}
      </Box>
    )
  })
}
