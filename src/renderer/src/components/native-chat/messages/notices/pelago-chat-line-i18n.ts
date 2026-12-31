// Lines Pelago writes into an employee's chat (a step given to another model, looking around, tidying up).
// They are saved in English, which agents and older versions read; people read them in their own language.
import type { Translate } from '@/i18n/use-translate'
import { mcpServerTitle } from '@/components/settings/mcp-servers/mcp-server-words'
import { botCodedText } from '../../../../../../shared/bots/bot-failure-copy'
import { nextFence } from '../../../../../../shared/ztc-bots/pelago-notice-text'

type Words = (match: RegExpExecArray, t: Translate) => string

/** "pelago-direct@openrouter/z-ai/glm-5" is the model "z-ai/glm-5". */
function modelName(tag: string, t: Translate): string {
  const at = tag.indexOf('/')
  return at === -1 ? t('pelago.chatLine.anotherModel', 'another model') : tag.slice(at + 1)
}

/** Older versions also named the model level: "(economy)", "escalated economy→balanced". */
const SUBTASK_RE =
  /^\[?Model subtask (completed|failed|timeout)( \u00b7 escalated(?: \S+)?)?\]? (\S+)(?: \((?:economy|balanced|frontier)\))?(?: \u00b7 (\d+) files)?$/

function subtaskWords(match: RegExpExecArray, t: Translate): string {
  const [, status, stronger, tag, files] = match
  const model = modelName(tag!, t)
  if (status === 'timeout') {
    return t('pelago.chatLine.stepTimedOut', '{{model}} took too long on its step and was stopped.', { model })
  }
  if (status === 'failed') {
    return stronger
      ? t('pelago.chatLine.stepFailedAgain', 'A stronger model, {{model}}, tried this step again and also failed.', { model })
      : t('pelago.chatLine.stepFailed', '{{model}} could not finish the step it was given.', { model })
  }
  const done = stronger
    ? t('pelago.chatLine.stepDoneAgain', 'A stronger model, {{model}}, finished this step.', { model })
    : t('pelago.chatLine.stepDone', '{{model}} finished the step it was given.', { model })
  return files
    ? `${done} ${t('pelago.chatLine.filesChanged', 'Files changed: {{count}}.', { count: Number(files) })}`
    : done
}

const SUBTASK_ENDS: Readonly<Record<string, Words>> = {
  'Subrun conversation closed before finishing.': (_match, t) =>
    t('pelago.chatLine.stepClosed', 'It stopped before it was finished.'),
  'Subrun prompt was refused before starting a turn.': (_match, t) =>
    t('pelago.chatLine.stepRefused', 'The model did not take the task.'),
  'Subrun ended before creating a turn.': (_match, t) =>
    t('pelago.chatLine.stepClosed', 'It stopped before it was finished.'),
  'Subrun turn failed to start within startup window.': (_match, t) =>
    t('pelago.chatLine.stepNotStarted', 'The model did not start in time.')
}

const LINES: readonly (readonly [RegExp, Words])[] = [
  [SUBTASK_RE, subtaskWords],
  [
    /^Look around turned off: the last (\d+) looks failed\. Turn it back on in Settings\.$/,
    (match, t) =>
      t('pelago.chatLine.lookAroundStopped', 'Look around was turned off because it failed {{count}} times in a row. You can turn it on again in this employee\u2019s settings.', {
        count: Number(match[1])
      })
  ],
  [/^Look around turned on$/, (_match, t) => t('pelago.chatLine.lookAroundOn', 'Look around was turned on.')],
  [/^Look around turned off$/, (_match, t) => t('pelago.chatLine.lookAroundOff', 'Look around was turned off.')],
  [/^Look around unchanged$/, (_match, t) => t('pelago.chatLine.lookAroundSame', 'Look around stays as it was.')],
  [/^Look around updated: [\s\S]+$/, (_match, t) => t('pelago.chatLine.lookAroundChanged', 'The settings of Look around were changed.')],
  [
    /^Tidy-up turned off: the last (\d+) tidy-ups failed\. ([\s\S]*)$/,
    (match, t) =>
      t('pelago.chatLine.tidyUpStopped', 'Memory tidy-up was turned off because it failed {{count}} times in a row. {{reason}}', {
        count: Number(match[1]),
        reason: botCodedText(match[2]!, null, t)
      }).trim()
  ],
  [
    /^Model downgraded by organization policy \([^)]*\): (\S+) \([^)]*\) \u2192 (\S+) \([^)]*\)\.$/,
    (match, t) =>
      t('pelago.chatLine.policyModel', 'The company settings do not allow {{chosen}} here, so this chat uses {{used}}.', {
        chosen: modelName(match[1]!, t),
        used: modelName(match[2]!, t)
      })
  ],
  [
    /^Model "([^"]+)" \([^)]*\) is blocked by organization model policy /,
    (match, t) =>
      t('pelago.chatLine.policyNoModel', 'The company settings do not allow {{chosen}}, and no other connected model is allowed. Change this in Model Routing Center.', {
        chosen: modelName(match[1]!, t)
      })
  ],
  [
    /^The bound company employee is currently paused or unavailable;/,
    (_match, t) =>
      t('pelago.chatLine.employeeAway', 'This chat\u2019s employee is paused or gone, so Pelago asks you before every step.')
  ],
  [
    /^Host MCP server\(s\) unavailable for this turn: ([\s\S]+)$/,
    (match, t) =>
      t('pelago.chatLine.toolsAway', 'Not connected at that time: {{names}}. This matters only if one of them was needed.', {
        names: match[1]!.split(', ').map(mcpServerTitle).join(t('components.settings.workspaceCleanup.listSeparator', ', '))
      })
  ],
  [
    /^Skipped additional image attachment\(s\) \(max (\d+) per turn\)\.$/,
    (match, t) =>
      t('pelago.chatLine.tooManyImages', 'Only {{count}} images can be sent at once, so the others were left out.', {
        count: Number(match[1])
      })
  ]
]

function known(line: string, t: Translate): string | null {
  for (const [pattern, words] of LINES) {
    const match = pattern.exec(line)
    if (match) {
      return words(match, t)
    }
  }
  return null
}

/** Null for a line Pelago did not write. */
export function localizePelagoChatLine(text: string, t: Translate): string | null {
  const trimmed = text.trim()
  const lines = trimmed.split('\n')
  // What the other model said follows its line, between marks meant for agents.
  if (lines.length > 1 && SUBTASK_RE.test(lines[0]!)) {
    const said = nextFence(lines, 1)?.text ?? lines.slice(1).join('\n')
    const end = Object.hasOwn(SUBTASK_ENDS, said) ? SUBTASK_ENDS[said]! : null
    return [known(lines[0]!, t), end ? end(SUBTASK_RE.exec(lines[0]!)!, t) : said].join('\n')
  }
  return known(trimmed, t)
}
