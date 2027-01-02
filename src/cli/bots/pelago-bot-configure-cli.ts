// CLI handler for `pelago bot configure` (subordinate agent/model, SOUL, description, inheritance, pause).
import { modelSyncWarningText, type BotModelSyncWarning } from '../../shared/bots/bot-model-sync'
import { BOT_AGENTS, type BotAgent } from '../../shared/bots/bot-agent-ids'
import type { BotLaunch } from '../../shared/bots/bot-launch'
import {
  getOptionalStringFlag,
  getOptionalStringFlagAllowingEmpty,
  getPresentStringFlag
} from '../arguments/flags'
import { readUtf8FlagFileSync } from '../arguments/read-flag-file'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots, findBot } from './bot'
import { pelagoCliBotCaller } from './pelago-cli-bot-caller'
import { formatStagedWriteCliOutput, type StagedWriteCliResponse } from './pelago-subordinate-cli'

function parseBoolFlag(raw: string | undefined, flag: string): boolean | undefined {
  if (raw === undefined) {
    return undefined
  }
  if (raw === 'true') {
    return true
  }
  if (raw === 'false') {
    return false
  }
  throw new RuntimeClientError('invalid_argument', `${flag} must be true or false.`)
}

function parseConfigureAgentFlag(flags: Map<string, string | boolean>): BotAgent | undefined {
  const rawAgent = getPresentStringFlag(flags, 'agent')?.trim()
  if (rawAgent === undefined) {
    return undefined
  }
  if (!(BOT_AGENTS as readonly string[]).includes(rawAgent)) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Invalid --agent "${rawAgent}". Supported agents: ${BOT_AGENTS.join(', ')}.`
    )
  }
  return rawAgent as BotAgent
}

function parseConfigureLaunchFlag(
  flags: Map<string, string | boolean>
): BotLaunch | null | undefined {
  const rawModel = getOptionalStringFlagAllowingEmpty(flags, 'model')
  if (rawModel === undefined) {
    return undefined
  }
  const trimmed = rawModel.trim()
  if (trimmed === '' || trimmed.toLowerCase() === 'none') {
    return null
  }
  return { model: trimmed }
}

export const botConfigureHandler: CommandHandler = async ({ flags, client, json }) => {
  const selector = getOptionalStringFlag(flags, 'bot')?.trim()
  if (!selector) {
    throw new RuntimeClientError('invalid_argument', 'Missing <subordinate> or --bot <subordinate>')
  }
  const target = await findBot(client, selector)
  const agent = parseConfigureAgentFlag(flags)
  const launch = parseConfigureLaunchFlag(flags)
  const soulFile = getOptionalStringFlag(flags, 'soul-file')
  const rawSoul = flags.get('soul')
  const soulText = soulFile
    ? readUtf8FlagFileSync(soulFile, '--soul-file')
    : typeof rawSoul === 'string'
      ? rawSoul
      : undefined
  const appendSoul = getOptionalStringFlag(flags, 'append-soul')
  const rawDesc = flags.get('description')
  const description = typeof rawDesc === 'string' ? rawDesc.trim() : undefined
  const paused = parseBoolFlag(getOptionalStringFlag(flags, 'paused'), '--paused')
  const inheritSharedSoul = parseBoolFlag(
    getOptionalStringFlag(flags, 'inherit-soul'),
    '--inherit-soul'
  )
  const inheritSharedMemory = parseBoolFlag(
    getOptionalStringFlag(flags, 'inherit-memory'),
    '--inherit-memory'
  )
  const inheritSharedSkills = parseBoolFlag(
    getOptionalStringFlag(flags, 'inherit-skills'),
    '--inherit-skills'
  )
  if (
    agent === undefined &&
    launch === undefined &&
    soulText === undefined &&
    appendSoul === undefined &&
    description === undefined &&
    paused === undefined &&
    inheritSharedSoul === undefined &&
    inheritSharedMemory === undefined &&
    inheritSharedSkills === undefined
  ) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Provide at least one configuration flag (e.g. --agent, --model, --soul, --append-soul, --description, --paused, --inherit-soul).'
    )
  }
  const reason = getOptionalStringFlag(flags, 'reason')
  const dryRun = flags.has('dry-run')
  const res = await callBots<StagedWriteCliResponse & { modelSyncWarning?: BotModelSyncWarning }>(client, 'bots.org.configureBot', {
    botId: target.id,
    ...(agent !== undefined ? { agent } : {}),
    ...(launch !== undefined ? { launch } : {}),
    ...(soulText !== undefined ? { soulText } : {}),
    ...(appendSoul !== undefined ? { appendSoul } : {}),
    ...(description !== undefined ? { description: description || null } : {}),
    ...(paused !== undefined ? { paused } : {}),
    ...(inheritSharedSoul !== undefined ? { inheritSharedSoul } : {}),
    ...(inheritSharedMemory !== undefined ? { inheritSharedMemory } : {}),
    ...(inheritSharedSkills !== undefined ? { inheritSharedSkills } : {}),
    ...(dryRun ? { dryRun: true } : {}),
    ...pelagoCliBotCaller(),
    ...(reason ? { reason } : {})
  })
  printResult(res, json, (val) =>
    val.modelSyncWarning ? modelSyncWarningText(val.modelSyncWarning) : formatStagedWriteCliOutput(val, `Configured bot ${val.bot?.name ?? target.name}.`)
  )
}
