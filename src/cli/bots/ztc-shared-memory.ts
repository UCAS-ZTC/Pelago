// CLI commands for `orca bot shared-memory`: list, add, forget, search, and topic read/write.
import { join } from 'node:path'
import { foundSkillsText, type FoundSkills } from '../../shared/skills/company-skill-words'
import type { ZtcSharedBotSnapshot } from '../../shared/ztc-bots/ztc-shared-bot-contract'
import { getOptionalStringFlag } from '../arguments/flags'
import { readUtf8FlagFileSync } from '../arguments/read-flag-file'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots, findBot } from './bot'
import { pelagoCliBotCaller } from './pelago-governance'
import { formatDepartmentMatches, searchDepartmentMemories } from './pelago-shared-memory-search-cli'
import { formatLocalTime } from '../output/local-time'

export const ZTC_BOT_SHARED_MEMORY_HANDLERS: Record<string, CommandHandler> = {
  'bot shared-memory list': async ({ client, json }) => {
    const result = await callBots<ZtcSharedBotSnapshot>(client, 'bots.shared.get', {})
    printResult(result, json, (value) => {
      const topics =
        value.topics.length > 0
          ? `\n\nShared topics (${join(value.folder, 'memory')}):\n- ${value.topics.join('\n- ')}`
          : ''
      return `${value.memory.trim()}${topics}`
    })
  },
  'bot shared-memory add': async ({ flags, client, json }) => {
    const textFile = getOptionalStringFlag(flags, 'text-file')
    const inlineText = getOptionalStringFlag(flags, 'text')
    if (textFile && inlineText !== undefined) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Pass either --text or --text-file, not both.'
      )
    }
    const text = textFile ? readUtf8FlagFileSync(textFile, '--text-file').trim() : inlineText?.trim()
    if (!text) {
      throw new RuntimeClientError('invalid_argument', 'Missing --text or --text-file')
    }
    const selector = getOptionalStringFlag(flags, 'bot')
    const botId = selector ? (await findBot(client, selector)).id : undefined
    const artifactId = getOptionalStringFlag(flags, 'artifact')?.trim()
    const spansRaw = getOptionalStringFlag(flags, 'spans')?.trim()
    if (spansRaw && !artifactId) {
      throw new RuntimeClientError('invalid_argument', '--spans requires --artifact <artifact-id>.')
    }
    const spanIds = spansRaw
      ? spansRaw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined
    if (spansRaw && (!spanIds || spanIds.length === 0)) {
      throw new RuntimeClientError('invalid_argument', '--spans must list at least one span ID.')
    }
    const result = await callBots<{ alreadyInMemory: boolean; line: string }>(
      client,
      'bots.shared.memory.add',
      {
        ...pelagoCliBotCaller(),
        ...(botId ? { botId } : {}),
        ...(artifactId
          ? { evidence: { artifactId, ...(spanIds?.length ? { spanIds } : {}) } }
          : {}),
        text
      }
    )
    printResult(result, json, (value) =>
      value.alreadyInMemory ? 'Already in shared memory.' : `Saved to shared memory: ${value.line}`
    )
  },
  'bot shared-memory forget': async ({ flags, client, json }) => {
    const fact = getOptionalStringFlag(flags, 'fact')?.trim()
    if (!fact) {
      throw new RuntimeClientError('invalid_argument', 'Missing --fact')
    }
    const selector = getOptionalStringFlag(flags, 'bot')
    const botId = selector ? (await findBot(client, selector)).id : undefined
    const result = await callBots<{
      forgot: boolean
      pendingApproval?: boolean
      proposal?: { proposalId: string }
    }>(client, 'bots.shared.memory.forget', {
      ...pelagoCliBotCaller(),
      ...(botId ? { botId } : {}),
      fact
    })
    if (!result.result.pendingApproval && !result.result.forgot) {
      throw new RuntimeClientError(
        'invalid_argument',
        'No line in shared MEMORY.md states that fact.'
      )
    }
    printResult(result, json, (value) =>
      value.pendingApproval
        ? `Queued shared memory removal for owner approval (${value.proposal?.proposalId ?? 'pending'}).`
        : 'Forgot from shared memory.'
    )
  },
  'bot shared-memory search': async ({ flags, client, json }) => {
    const query = getOptionalStringFlag(flags, 'query')?.trim()
    if (!query) {
      throw new RuntimeClientError('invalid_argument', 'Missing --query')
    }
    const result = await callBots<{ matches: { file: string; line: string }[]; skills?: FoundSkills }>(
      client,
      'bots.shared.memory.search',
      { query }
    )
    const departments = flags.has('departments')
      ? await searchDepartmentMemories(client, query)
      : undefined
    printResult(
      { ...result, result: { ...result.result, ...(departments ? { departments } : {}) } },
      json,
      ({ matches, skills }) =>
        [
          matches.length > 0
            ? matches.map((item) => `[${item.file}] ${item.line}`).join('\n')
            : departments
              ? null
              : 'No shared memory matches found.',
          departments ? formatDepartmentMatches(departments) : null,
          // A host older than this command says nothing about skills.
          skills
            ? foundSkillsText(skills, matches.length + (departments?.matches.length ?? 0) > 0)
            : null
        ]
          .filter(Boolean)
          .join('\n\n')
    )
  },
  'bot shared-memory topic-read': async ({ flags, client, json }) => {
    const name = getOptionalStringFlag(flags, 'name')?.trim()
    if (!name) {
      throw new RuntimeClientError('invalid_argument', 'Missing <name>')
    }
    const result = await callBots<{ name: string; content: string | null }>(
      client,
      'bots.shared.topic.read',
      { name }
    )
    if (result.result.content === null) {
      throw new RuntimeClientError('not_found', `Shared memory topic not found: ${name}`)
    }
    printResult(result, json, (value) => value.content ?? '')
  },
  'bot shared-memory topic-write': async ({ flags, client, json }) => {
    const name = getOptionalStringFlag(flags, 'name')?.trim()
    if (!name) {
      throw new RuntimeClientError('invalid_argument', 'Missing <name>')
    }
    const textFile = getOptionalStringFlag(flags, 'text-file')
    const inlineText = getOptionalStringFlag(flags, 'text')
    if (textFile && inlineText !== undefined) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Pass either --text or --text-file, not both.'
      )
    }
    const content = textFile ? readUtf8FlagFileSync(textFile, '--text-file') : inlineText
    if (content === undefined) {
      throw new RuntimeClientError('invalid_argument', 'Missing --text or --text-file')
    }
    const result = await callBots<{ saved: string }>(client, 'bots.shared.topic.write', {
      ...pelagoCliBotCaller(),
      name,
      content
    })
    printResult(result, json, (value) => `Saved shared topic memory/${value.saved}`)
  },
  'bot shared-memory topic-delete': async ({ flags, client, json }) => {
    const name = getOptionalStringFlag(flags, 'name')?.trim()
    if (!name) {
      throw new RuntimeClientError('invalid_argument', 'Missing <name>')
    }
    const reason = getOptionalStringFlag(flags, 'reason')
    const result = await callBots<{
      deleted: boolean
      pendingApproval?: boolean
      proposal?: { proposalId: string }
    }>(client, 'bots.shared.topic.delete', {
      ...pelagoCliBotCaller(),
      name,
      ...(reason ? { reason } : {})
    })
    printResult(result, json, (value) =>
      value.pendingApproval
        ? `Queued shared topic deletion for owner approval (${value.proposal?.proposalId ?? 'pending'}).`
        : value.deleted
          ? `Deleted shared topic memory/${name}`
          : `Shared memory topic not found: ${name}`
    )
  },
  'bot shared-memory history': async ({ client, json }) => {
    const result = await callBots<{
      rows: { id: string; at: number; summary?: string; added?: unknown[]; removed?: unknown[] }[]
    }>(client, 'bots.shared.memory.history', {})
    printResult(result, json, ({ rows }) =>
      rows.length === 0
        ? 'No shared memory history entries recorded.'
        : rows
            .map(
              (row) =>
                `${row.id}  ${formatLocalTime(row.at)}  ${row.summary ?? `added=${row.added?.length ?? 0} removed=${row.removed?.length ?? 0}`}`
            )
            .join('\n')
    )
  },
  'bot shared-memory undo': async ({ flags, client, json }) => {
    const id = getOptionalStringFlag(flags, 'id')?.trim()
    if (!id) {
      throw new RuntimeClientError('invalid_argument', 'Missing --id <history-id>')
    }
    const reason = getOptionalStringFlag(flags, 'reason')
    const result = await callBots<{
      undone: boolean
      pendingApproval?: boolean
      proposal?: { proposalId: string }
    }>(client, 'bots.shared.memory.undo', {
      ...pelagoCliBotCaller(),
      id,
      ...(reason ? { reason } : {})
    })
    printResult(result, json, (value) =>
      value.pendingApproval
        ? `Queued shared memory undo for owner approval (${value.proposal?.proposalId ?? 'pending'}).`
        : value.undone
          ? `Undid shared memory history entry ${id}.`
          : `Could not undo shared memory history entry ${id} (not found or superseded).`
    )
  }
}
