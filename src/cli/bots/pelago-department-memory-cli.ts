// Item-level CLI commands for department MEMORY.md: `bot dept memory-add`, `memory-forget`, `memory-search`.
import { addBotMemoryFact, botMemoryDate, parseBotMemoryFacts } from '../../shared/bot-memory-lines'
import { botMemoryFactHasWords } from '../../shared/bot-memory-quick-add'
import { scoreSharedMemoryLineMatch } from '../../shared/text/cjk-tokenizer'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import { getOptionalStringFlag } from '../arguments/flags'
import { readUtf8FlagFileSync } from '../arguments/read-flag-file'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots } from './bot'
import { pelagoCliBotCaller } from './pelago-governance'

type RpcClient = Parameters<typeof callBots>[0]
type RequireDept = (
  flags: Map<string, string | boolean>,
  client: RpcClient
) => Promise<PelagoDepartmentRecord>
type DeptSaveResult = {
  ok?: boolean
  conflict?: boolean
  pendingApproval?: boolean
  proposal?: { proposalId: string }
}

export function buildPelagoDepartmentMemoryHandlers(
  requireDept: RequireDept
): Record<string, CommandHandler> {
  return {
    'bot dept memory-add': async ({ flags, client, json }) => {
      const dept = await requireDept(flags, client)
      const textFile = getOptionalStringFlag(flags, 'text-file')
      const inlineText = getOptionalStringFlag(flags, 'text')
      if (textFile && inlineText !== undefined) {
        throw new RuntimeClientError('invalid_argument', 'Pass either --text or --text-file, not both.')
      }
      const fact = textFile ? readUtf8FlagFileSync(textFile, '--text-file').trim() : inlineText?.trim()
      if (!fact) {
        throw new RuntimeClientError('invalid_argument', 'Missing --text or --text-file')
      }
      const current = await callBots<{ deptId: string; text: string; signature?: string }>(
        client,
        'bots.org.departments.memory.get',
        { deptId: dept.deptId }
      )
      const normalizedFact = fact.replace(/\r?\n+/g, ' ')
      if (!botMemoryFactHasWords(normalizedFact)) {
        throw new RuntimeClientError('invalid_argument', 'Memory fact must contain meaningful text.')
      }
      const nextText = addBotMemoryFact(
        current.result.text,
        normalizedFact,
        botMemoryDate(new Date())
      )
      if (nextText === current.result.text) {
        printResult(
          { ...current, result: { alreadyInMemory: true, deptId: dept.deptId } },
          json,
          () => `Already in department "${dept.name}" MEMORY.md.`
        )
        return
      }
      const reason = getOptionalStringFlag(flags, 'reason')
      const saved = await callBots<DeptSaveResult>(client, 'bots.org.departments.memory.save', {
        deptId: dept.deptId,
        text: nextText,
        ...(current.result.signature ? { expectedSignature: current.result.signature } : {}),
        ...pelagoCliBotCaller(),
        ...(reason ? { reason } : {})
      })
      printResult(saved, json, (val) =>
        val.pendingApproval
          ? `Queued department memory addition for owner approval (${val.proposal?.proposalId ?? 'pending'}).`
          : `Saved to department "${dept.name}" MEMORY.md.`
      )
    },

    'bot dept memory-forget': async ({ flags, client, json }) => {
      const dept = await requireDept(flags, client)
      const fact = getOptionalStringFlag(flags, 'fact')?.trim()
      if (!fact) {
        throw new RuntimeClientError('invalid_argument', 'Missing --fact <words>')
      }
      const current = await callBots<{ deptId: string; text: string; signature?: string }>(
        client,
        'bots.org.departments.memory.get',
        { deptId: dept.deptId }
      )
      const lower = fact.toLowerCase()
      const facts = parseBotMemoryFacts(current.result.text)
      const target =
        facts.find((f) => f.text.toLowerCase() === lower) ??
        facts.find((f) => f.text.toLowerCase().includes(lower))
      if (!target) {
        throw new RuntimeClientError(
          'invalid_argument',
          `No line in department "${dept.name}" MEMORY.md states that fact.`
        )
      }
      const lines = current.result.text.replace(/\r\n/g, '\n').split('\n')
      const nextText = lines.filter((_, idx) => idx !== target.line).join('\n')
      const reason = getOptionalStringFlag(flags, 'reason')
      const saved = await callBots<DeptSaveResult>(client, 'bots.org.departments.memory.save', {
        deptId: dept.deptId,
        text: nextText,
        ...(current.result.signature ? { expectedSignature: current.result.signature } : {}),
        ...pelagoCliBotCaller(),
        ...(reason ? { reason } : {})
      })
      printResult(saved, json, (val) =>
        val.pendingApproval
          ? `Queued department memory removal for owner approval (${val.proposal?.proposalId ?? 'pending'}).`
          : `Forgot fact from department "${dept.name}" MEMORY.md.`
      )
    },

    'bot dept memory-search': async ({ flags, client, json }) => {
      const dept = await requireDept(flags, client)
      const query = getOptionalStringFlag(flags, 'query')?.trim()
      if (!query) {
        throw new RuntimeClientError('invalid_argument', 'Missing --query <words>')
      }
      const current = await callBots<{ deptId: string; text: string }>(
        client,
        'bots.org.departments.memory.get',
        { deptId: dept.deptId }
      )
      const matches: { line: string; score: number }[] = []
      for (const raw of current.result.text.split(/\r?\n/)) {
        const trimmed = raw.trim()
        if (!trimmed) {
          continue
        }
        const score = scoreSharedMemoryLineMatch(trimmed, query)
        if (score > 0) {
          matches.push({ line: trimmed, score })
        }
      }
      matches.sort((a, b) => b.score - a.score)
      const rows = matches.slice(0, 100).map((m) => m.line)
      printResult(
        { ...current, result: { deptId: dept.deptId, deptName: dept.name, matches: rows } },
        json,
        () =>
          rows.length === 0
            ? `No matches found in department "${dept.name}" MEMORY.md.`
            : rows.map((line) => `[dept:${dept.name}] ${line}`).join('\n')
      )
    }
  }
}
