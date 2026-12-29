// CLI handlers for workflow plans: `bot pipeline create|confirm|try|discard|tools`. The host reads and checks the
// plan, the same way as for the native tool; nothing of it is repeated here.
import { WORKFLOW_PLAN_EXAMPLE } from '../../shared/ztc-bots/pelago-workflow-examples'
import type { PelagoPipelineDefinition } from '../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoWorkflowDraft } from '../../shared/ztc-bots/pelago-workflow-plan'
import { readStdin } from '../arguments/flag-or-stdin-payload'
import { getBooleanFlag, getOptionalStringFlag } from '../arguments/flags'
import { readUtf8FlagFile } from '../arguments/read-flag-file'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots } from './bot'
import { pelagoCliBotCaller } from './pelago-governance'

export async function readJsonFromPathOrStdin(
  filePath: string,
  label: string,
  otherFlags: string
): Promise<Record<string, unknown>> {
  const raw =
    filePath === '-'
      ? await readStdin(label, `Pipe the ${label} JSON into this command, or use ${otherFlags}.`)
      : await readUtf8FlagFile(filePath, label)
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.replace(/^\ufeff/, ''))
  } catch (err) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Invalid ${label} JSON: ${err instanceof Error ? err.message : String(err)}`
    )
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new RuntimeClientError('invalid_argument', `${label} JSON must be an object.`)
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: verified plain JSON object.
  return parsed as Record<string, unknown>
}

function answerTarget(flags: HandlerContext['flags']): { pipelineId: string; revision: number } {
  const pipelineId = getOptionalStringFlag(flags, 'pipeline-id')?.trim()
  const revision = Number(getOptionalStringFlag(flags, 'revision')?.trim())
  if (!pipelineId || !Number.isInteger(revision) || revision < 1) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Required: <pipeline-id> --revision <n>, as printed when the plan was handed in.'
    )
  }
  return { pipelineId, revision }
}

type OwnTools = {
  employee: string
  mcp: { name: string; operations: { name: string; does: string; changesThings: boolean }[] }[]
  skills: { name: string; does: string }[]
  notAnswering?: string[]
}

export const PELAGO_WORKFLOW_PLAN_HANDLERS: Record<string, CommandHandler> = {
  'bot pipeline create': async ({ flags, client, json }) => {
    if (getBooleanFlag(flags, 'example')) {
      console.log(JSON.stringify(WORKFLOW_PLAN_EXAMPLE, null, 2))
      return
    }
    const filePath = getOptionalStringFlag(flags, 'file')?.trim()
    if (!filePath) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Missing --file <path|->. `pelago bot pipeline create --example` prints a whole small plan.'
      )
    }
    const plan = await readJsonFromPathOrStdin(filePath, 'plan', '--file <path>')
    const res = await callBots<{ draft: PelagoWorkflowDraft | null; text: string }>(
      client,
      'pelago.pipelines.drafts.create',
      { plan, ...pelagoCliBotCaller() }
    )
    printResult(res, json, ({ text }) => text)
  },

  'bot pipeline confirm': async ({ flags, client, json }) => {
    const res = await callBots<{ pipeline: PelagoPipelineDefinition }>(
      client,
      'pelago.pipelines.drafts.confirm',
      { ...answerTarget(flags), ...pelagoCliBotCaller() }
    )
    printResult(
      res,
      json,
      ({ pipeline }) =>
        `Workflow "${pipeline.name}" (${pipeline.pipelineId} v${pipeline.version}) is ${pipeline.enabled ? 'switched on' : 'saved, but switched off'}.`
    )
  },

  'bot pipeline try': async ({ flags, client, json }) => {
    const res = await callBots<{ runId: string }>(client, 'pelago.pipelines.drafts.trial', {
      ...answerTarget(flags),
      ...pelagoCliBotCaller()
    })
    printResult(
      res,
      json,
      ({ runId }) => `Trial run ${runId} has started. Nothing was switched on; its report comes into the chat.`
    )
  },

  'bot pipeline discard': async ({ flags, client, json }) => {
    const res = await callBots<{ discarded: boolean }>(
      client,
      'pelago.pipelines.drafts.discard',
      { ...answerTarget(flags), ...pelagoCliBotCaller() }
    )
    printResult(res, json, () => 'The plan was dropped.')
  },

  'bot pipeline tools': async ({ flags, client, json }) => {
    const employee = getOptionalStringFlag(flags, 'employee')?.trim()
    if (!employee) {
      throw new RuntimeClientError('invalid_argument', 'Missing <employee>: their name.')
    }
    const res = await callBots<OwnTools>(client, 'pelago.pipelines.ownTools', {
      employee,
      ...pelagoCliBotCaller()
    })
    printResult(res, json, ({ mcp, skills, notAnswering = [] }) => {
      const lines = [
        ...mcp.flatMap(({ name, operations }) => [
          `mcp ${name}`,
          ...operations.map(
            (entry) =>
              `  ${entry.name}${entry.changesThings ? ' (may change things)' : ''} - ${entry.does}`
          )
        ]),
        ...skills.map((skill) => `skill ${skill.name} - ${skill.does}`),
        ...notAnswering.map((name) => `mcp ${name}: does not answer now`)
      ]
      return lines.length > 0 ? lines.join('\n') : `The owner added no tools for ${employee}.`
    })
  }
}
