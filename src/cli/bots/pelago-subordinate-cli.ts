// CLI handlers for hierarchical subordinate inspect, staged memory/skill writes, and governance matrix.
import {
  formatPelagoGovernanceMatrixText,
  type PelagoGovernanceMatrixResult
} from '../../shared/ztc-bots/pelago-governance-matrix'
import type { PelagoModelChange } from '../../shared/ztc-bots/pelago-model-change'
import type { PelagoSubordinateInspectResult } from '../../shared/ztc-bots/pelago-subordinate-rw-contract'
import { getOptionalStringFlag } from '../arguments/flags'
import { readUtf8FlagFileSync } from '../arguments/read-flag-file'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots, findBot } from './bot'
import { pelagoCliBotCaller } from './pelago-cli-bot-caller'

export type StagedWriteCliResponse = {
  bot?: { name: string }
  dryRun?: boolean
  predictedEffect?: string
  pendingApproval?: boolean
  staged?: boolean
  proposal?: { proposalId: string }
  message?: string
  diffSummary?: string
  diffPreview?: string
  targetLabel?: string
  targetBotName?: string
  /** The default model before and after; an older host sends none. */
  modelChange?: Pick<PelagoModelChange, 'summary'>
}

export function formatStagedWriteCliOutput(
  val: StagedWriteCliResponse,
  fallbackApplied: string
): string {
  const modelLine = val.modelChange ? `Default model: ${val.modelChange.summary}` : null
  if (val.dryRun) {
    const lines = [
      `[DRY-RUN] target=${val.targetBotName ?? val.bot?.name ?? 'bot'}${val.targetLabel ? ` (${val.targetLabel})` : ''} predictedEffect=${val.predictedEffect ?? 'unknown'}`,
      ...(modelLine ? [modelLine] : []),
      ...(val.diffSummary ? [`Diff: ${val.diffSummary}`] : []),
      ...(val.diffPreview ? ['', val.diffPreview] : [])
    ]
    return lines.join('\n')
  }
  if (val.pendingApproval) {
    const queued =
      val.message ??
      `Staged version written and queued for founder approval (proposalId=${val.proposal?.proposalId ?? 'pending'}). It will take effect automatically upon approval.`
    return modelLine ? `${queued}\n${modelLine}` : queued
  }
  const applied = val.diffSummary ? `${fallbackApplied} (${val.diffSummary})` : fallbackApplied
  return modelLine ? `${applied}\n${modelLine}` : applied
}

function formatEffectiveManager(org: PelagoSubordinateInspectResult['profile']['org']): string {
  const managerLabel = org.effectiveManagerName ?? org.effectiveManagerBotId
  if (org.managerAssignment === 'owner' || !managerLabel) {
    return 'Founder / Owner'
  }
  if (org.managerAssignment === 'default_chief') {
    return `${managerLabel} (default -> Chief of Staff)`
  }
  if (org.managerAssignment === 'department_head') {
    return `${managerLabel} (department head)`
  }
  return `${managerLabel} (explicit)`
}

export function formatInspectOutput(val: PelagoSubordinateInspectResult): string {
  const { profile } = val
  const descSuffix =
    profile.descriptionSource === 'soul_derived'
      ? ' (derived from SOUL.md)'
      : profile.descriptionSource === 'stored'
        ? ' (stored)'
        : ''
  const lines: string[] = [
    `${profile.name} <${profile.org.role}>  id=${profile.id}  agent=${profile.agent}${profile.paused ? ' (paused)' : ''}`,
    `Description: ${profile.description ? `${profile.description}${descSuffix}` : '(none)'}`,
    `Org: title=${profile.org.title ?? '-'} level=${profile.org.level ?? '-'} dept=${profile.org.department ?? '-'}`,
    `Manager: ${formatEffectiveManager(profile.org)}`,
    `Inherit shared: soul=${profile.inheritSharedSoul} memory=${profile.inheritSharedMemory} skills=${profile.inheritSharedSkills}`,
    `SOUL.md (sha256=${val.soulSha256.slice(0, 12)}):`,
    val.soul.trim() || '(empty)'
  ]
  if (val.memory !== undefined) {
    lines.push(
      '',
      `Private Memory (MEMORY.md, sha256=${(val.memorySha256 ?? '').slice(0, 12)}):`,
      val.memory.trim() || '(empty)',
      `Memory topics: ${val.memoryTopics?.length ? val.memoryTopics.join(', ') : '(none)'}`
    )
  } else {
    lines.push(
      '',
      'Private Memory: (omitted; re-run without --no-memory or pass --include-memory)'
    )
  }
  if (val.topic) {
    lines.push(
      '',
      `memory/${val.topic.name}.md (exists=${val.topic.exists}, sha256=${val.topic.sha256.slice(0, 12)}):`,
      val.topic.content.trim() || '(empty)'
    )
  }
  if (val.skills !== undefined) {
    lines.push(
      '',
      `Private Skills (${val.skills.length}):`,
      ...(val.skills.length > 0
        ? val.skills.map(
            (s) => `- ${s.slug} (${s.name})${s.description ? `: ${s.description}` : ''}`
          )
        : ['(none)'])
    )
  } else {
    lines.push(
      '',
      'Private Skills: (omitted; re-run without --no-skills or pass --include-skills)'
    )
  }
  if (val.skill) {
    lines.push(
      '',
      `skills/${val.skill.slug}/SKILL.md (exists=${val.skill.exists}, sha256=${val.skill.sha256.slice(0, 12)}):`,
      val.skill.content.trim() || '(empty)'
    )
  }
  return lines.join('\n')
}

export const PELAGO_SUBORDINATE_CLI_HANDLERS: Record<string, CommandHandler> = {
  'bot inspect': async ({ flags, client, json }) => {
    const selector = getOptionalStringFlag(flags, 'bot')?.trim()
    if (!selector) {
      throw new RuntimeClientError('invalid_argument', 'Missing --bot <name|id>')
    }
    const target = await findBot(client, selector)
    const skillName = getOptionalStringFlag(flags, 'skill')?.trim()
    const topicName = getOptionalStringFlag(flags, 'topic')?.trim()
    const includeMemory = flags.has('include-memory') || !flags.has('no-memory')
    const includeSkills = flags.has('include-skills') || !flags.has('no-skills')
    const res = await callBots<PelagoSubordinateInspectResult>(
      client,
      'bots.org.subordinate.inspect',
      {
        botId: target.id,
        includeMemory,
        includeSkills,
        ...(skillName ? { skillName } : {}),
        ...(topicName ? { topicName } : {}),
        ...pelagoCliBotCaller()
      }
    )
    printResult(res, json, formatInspectOutput)
  },

  'bot memory-write': async ({ flags, client, json }) => {
    const selector = getOptionalStringFlag(flags, 'bot')?.trim()
    if (!selector) {
      throw new RuntimeClientError('invalid_argument', 'Missing --bot <name|id>')
    }
    const target = await findBot(client, selector)
    const textFile = getOptionalStringFlag(flags, 'text-file')
    const rawText = flags.get('text')
    const text = textFile
      ? readUtf8FlagFileSync(textFile, '--text-file')
      : typeof rawText === 'string'
        ? rawText
        : undefined
    const append = getOptionalStringFlag(flags, 'append')
    if (text === undefined && append === undefined) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Provide one of --text, --append, or --text-file.'
      )
    }
    const topic = getOptionalStringFlag(flags, 'topic')?.trim()
    const reason = getOptionalStringFlag(flags, 'reason')
    const dryRun = flags.has('dry-run')
    const res = await callBots<StagedWriteCliResponse>(
      client,
      'bots.org.subordinate.memoryWrite',
      {
        botId: target.id,
        ...(text !== undefined ? { text } : {}),
        ...(append !== undefined ? { append } : {}),
        ...(topic ? { topic } : {}),
        ...(reason ? { reason } : {}),
        ...(dryRun ? { dryRun: true } : {}),
        ...pelagoCliBotCaller()
      }
    )
    printResult(res, json, (val) =>
      formatStagedWriteCliOutput(
        val,
        `Updated private ${topic ? `memory/${topic}.md` : 'MEMORY.md'} for ${target.name}.`
      )
    )
  },

  'bot skill-write': async ({ flags, client, json }) => {
    const selector = getOptionalStringFlag(flags, 'bot')?.trim()
    if (!selector) {
      throw new RuntimeClientError('invalid_argument', 'Missing --bot <name|id>')
    }
    const skill = getOptionalStringFlag(flags, 'skill')?.trim()
    if (!skill) {
      throw new RuntimeClientError('invalid_argument', 'Missing --skill <slug>')
    }
    const textFile = getOptionalStringFlag(flags, 'text-file')
    const rawText = flags.get('text')
    const text = textFile
      ? readUtf8FlagFileSync(textFile, '--text-file')
      : typeof rawText === 'string'
        ? rawText
        : undefined
    if (text === undefined) {
      throw new RuntimeClientError('invalid_argument', 'Provide --text or --text-file.')
    }
    const target = await findBot(client, selector)
    const reason = getOptionalStringFlag(flags, 'reason')
    const dryRun = flags.has('dry-run')
    const res = await callBots<StagedWriteCliResponse>(
      client,
      'bots.org.subordinate.skillWrite',
      {
        botId: target.id,
        skill,
        text,
        ...(reason ? { reason } : {}),
        ...(dryRun ? { dryRun: true } : {}),
        ...pelagoCliBotCaller()
      }
    )
    printResult(res, json, (val) =>
      formatStagedWriteCliOutput(val, `Updated private skill "${skill}" for ${target.name}.`)
    )
  },

  'bot governance matrix': async ({ flags, client, json }) => {
    const selector = getOptionalStringFlag(flags, 'bot')?.trim()
    const botId = selector ? (await findBot(client, selector)).id : undefined
    const res = await callBots<PelagoGovernanceMatrixResult>(
      client,
      'bots.org.governance.matrix',
      {
        ...(botId ? { botId } : {}),
        ...pelagoCliBotCaller()
      }
    )
    printResult(res, json, formatPelagoGovernanceMatrixText)
  }
}
