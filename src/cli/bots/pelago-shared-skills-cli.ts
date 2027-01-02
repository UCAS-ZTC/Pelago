// CLI commands for the skills all employees inherit: `bot shared-skills list|show|add|remove`.
import { resolve } from 'node:path'
import type {
  PelagoSharedSkillChangeResult,
  PelagoSharedSkillEntry,
  PelagoSharedSkillFileInfo,
  PelagoSharedSkillShowResult
} from '../../shared/ztc-bots/pelago-shared-skill-contract'
import { getOptionalStringFlag } from '../arguments/flags'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots } from './bot'
import { pelagoCliBotCaller } from './pelago-cli-bot-caller'
import { formatStagedWriteCliOutput } from './pelago-subordinate-cli'

const PROBLEM_TEXT: Record<NonNullable<PelagoSharedSkillEntry['problem']>, string> = {
  link: 'link to another folder',
  no_skill_file: 'no valid SKILL.md, employees do not get it'
}

function requiredFlag(flags: HandlerContext['flags'], flag: string, hint: string): string {
  const value = getOptionalStringFlag(flags, flag)?.trim()
  if (!value) {
    throw new RuntimeClientError('invalid_argument', `Missing ${hint}`)
  }
  return value
}

function formatEntry(skill: PelagoSharedSkillEntry): string {
  return skill.problem
    ? `- ${skill.entry} (${PROBLEM_TEXT[skill.problem]})`
    : `- ${skill.entry} (${skill.name}): ${skill.description}`
}

const formatFiles = (files: readonly PelagoSharedSkillFileInfo[]): string =>
  files.map(({ path, bytes }) => `${path || '(link)'} (${bytes} bytes)`).join(', ')

function formatChange(value: PelagoSharedSkillChangeResult, applied: string): string {
  const leftOut = value.leftOut?.length ? `\nLeft out: ${value.leftOut.join(', ')}` : ''
  return `${formatStagedWriteCliOutput(value, applied)}\nFiles: ${formatFiles(value.files)}${leftOut}`
}

export const PELAGO_SHARED_SKILLS_HANDLERS: Record<string, CommandHandler> = {
  'bot shared-skills list': async ({ client, json }) => {
    const res = await callBots<{ skills: PelagoSharedSkillEntry[] }>(
      client,
      'bots.shared.skills.list',
      {}
    )
    printResult(res, json, ({ skills }) =>
      skills.length === 0 ? 'There are no shared skills.' : skills.map(formatEntry).join('\n')
    )
  },

  'bot shared-skills show': async ({ flags, client, json }) => {
    const name = requiredFlag(flags, 'name', '<name>')
    const part = getOptionalStringFlag(flags, 'part')?.trim()
    const res = await callBots<PelagoSharedSkillShowResult>(client, 'bots.shared.skills.show', {
      name,
      ...(part ? { path: part } : {}),
      ...pelagoCliBotCaller()
    })
    printResult(
      res,
      json,
      (value) =>
        `${formatEntry(value)}\nFiles: ${formatFiles(value.files)}\n\n${value.path}:\n${value.content.trimEnd()}`
    )
  },

  'bot shared-skills add': async ({ flags, client, cwd, json }) => {
    const source = requiredFlag(flags, 'source', '--source <folder|text file>')
    const name = getOptionalStringFlag(flags, 'name')?.trim()
    const reason = getOptionalStringFlag(flags, 'reason')
    const res = await callBots<PelagoSharedSkillChangeResult>(client, 'bots.shared.skills.add', {
      source: resolve(cwd, source),
      ...(name ? { name } : {}),
      ...(flags.has('replace') ? { replace: true } : {}),
      ...(flags.has('dry-run') ? { dryRun: true } : {}),
      ...pelagoCliBotCaller(),
      ...(reason ? { reason } : {})
    })
    printResult(res, json, (value) =>
      formatChange(value, `Added the shared skill "${value.skill}" for all employees.`)
    )
  },

  'bot shared-skills remove': async ({ flags, client, json }) => {
    const name = requiredFlag(flags, 'name', '<name>')
    const reason = getOptionalStringFlag(flags, 'reason')
    const res = await callBots<PelagoSharedSkillChangeResult>(client, 'bots.shared.skills.remove', {
      name,
      ...(flags.has('dry-run') ? { dryRun: true } : {}),
      ...pelagoCliBotCaller(),
      ...(reason ? { reason } : {})
    })
    printResult(res, json, (value) =>
      formatChange(
        value,
        `Removed the shared skill "${value.skill}". The owner can undo this in the audit record.`
      )
    )
  }
}
