// The two rows a workflow writes into the chat it was made in: a plan that waits, and how a run went. The
// data rides in the provider frame of a status line: every build shows the line's sentence, and a build that
// does not know the frame keeps the chat as it is.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { claimsMarkHostWords, PelagoClaimsMarkSchema, type PelagoClaimsMark } from './pelago-claims-mark'
import type { SimpleWorkflowLocale } from './pelago-simple-workflow-copy'
import type { PelagoWorkflowDraftNotice, PelagoWorkflowToolUse } from './pelago-workflow-plan'

export const WORKFLOW_DRAFT_FRAME_KIND = 'pelago-workflow-draft.v1'
export const WORKFLOW_REPORT_FRAME_KIND = 'pelago-workflow-report.v1'

/** Written by the host from the run's record when a run has ended; no model has a hand in it. */
export type PelagoWorkflowRunReport = {
  runId: string
  pipelineId: string
  name: string
  outcome: 'completed' | 'failed' | 'canceled'
  /** A trial of a plan, not the workflow itself. */
  trial: boolean
  /** The last step's result, shortened; null when there is none. */
  result: string | null
  /** Why it failed or stopped. */
  problem: string | null
  /** Full paths of files the results name and that are really there. */
  files: string[]
  toolsUsed: Pick<PelagoWorkflowToolUse, 'kind' | 'name' | 'operation' | 'calls' | 'failed'>[]
  /** What in its results does not fit Pelago's own record. */
  claimsMark?: PelagoClaimsMark
  endedAt: number
}

/** On the text block of such a row, as every client projects it. */
export type PelagoWorkflowRowFields = {
  /** A plan made in this chat; its state is read live from `pelago.pipelines.drafts.get`. */
  workflowDraft?: PelagoWorkflowDraftNotice
  /** How a run of a workflow made in this chat went. */
  workflowReport?: PelagoWorkflowRunReport
}

export const WORKFLOW_REPORT_RESULT_CHARS = 1_200
export const WORKFLOW_REPORT_MAX_FILES = 8
export const WORKFLOW_REPORT_MAX_TOOLS = 24

const DraftNoticeSchema = lazyZodSchema(() =>
  z.object({
    pipelineId: z.string().min(1),
    revision: z.number().int().min(1),
    name: z.string()
  })
)

export const PelagoWorkflowRunReportSchema = lazyZodSchema(() =>
  z.object({
    runId: z.string().min(1),
    pipelineId: z.string().min(1),
    name: z.string(),
    outcome: z.enum(['completed', 'failed', 'canceled']),
    trial: z.boolean(),
    result: z.string().nullable(),
    problem: z.string().nullable(),
    files: z.array(z.string()),
    toolsUsed: z.array(
      z.object({
        kind: z.enum(['mcp', 'skill', 'program', 'built_in']),
        name: z.string(),
        operation: z.string().nullable(),
        calls: z.number(),
        failed: z.number()
      })
    ),
    claimsMark: PelagoClaimsMarkSchema.optional(),
    endedAt: z.number()
  })
)

type Frame = { provider: string; kind: string; payload: { head: string; truncated: boolean } }

function readFrame<T>(frame: Frame | undefined, kind: string, schema: z.ZodType<T>): T | undefined {
  if (frame?.provider !== 'orca' || frame.kind !== kind || frame.payload.truncated) {
    return undefined
  }
  try {
    return schema.safeParse(JSON.parse(frame.payload.head)).data
  } catch {
    return undefined
  }
}

export function readWorkflowDraftNotice(
  frame: Frame | undefined
): PelagoWorkflowDraftNotice | undefined {
  return readFrame(frame, WORKFLOW_DRAFT_FRAME_KIND, DraftNoticeSchema)
}

export function readWorkflowRunReport(
  frame: Frame | undefined
): PelagoWorkflowRunReport | undefined {
  return readFrame(frame, WORKFLOW_REPORT_FRAME_KIND, PelagoWorkflowRunReportSchema)
}

const WORKFLOWS_PAGE: Readonly<Record<SimpleWorkflowLocale, string>> = {
  zh: '自动化 > 工作流程',
  'zh-Hant': '自動化 > 工作流程',
  en: 'Automations > Workflows'
}

/** The sentence a build without the card shows. */
export function workflowDraftRowText(
  { name, revision }: PelagoWorkflowDraftNotice,
  locale: SimpleWorkflowLocale
): string {
  const page = WORKFLOWS_PAGE[locale]
  switch (locale) {
    case 'zh':
      return revision > 1
        ? `工作流程「${name}」的方案改好了，等你确认后才会启用。也可以在「${page}」里查看。`
        : `工作流程「${name}」的方案写好了，等你确认后才会启用。也可以在「${page}」里查看。`
    case 'zh-Hant':
      return revision > 1
        ? `工作流程「${name}」的方案改好了，等你確認後才會啟用。也可以在「${page}」裡查看。`
        : `工作流程「${name}」的方案寫好了，等你確認後才會啟用。也可以在「${page}」裡查看。`
    case 'en':
      return revision > 1
        ? `The plan for the workflow "${name}" was changed. It is not switched on until you confirm it, here or under ${page}.`
        : `The plan for the workflow "${name}" is ready. It is not switched on until you confirm it, here or under ${page}.`
  }
}

type Counted = PelagoWorkflowRunReport['toolsUsed'][number]
const toolLabel = ({ name, operation }: Counted): string =>
  operation ? `${name} / ${operation}` : name

/** The report as plain text, for builds and mirrors without the card. Own tools only: which files an
 *  employee opened on the way says nothing to the owner. */
export function workflowReportRowText(
  report: PelagoWorkflowRunReport,
  locale: SimpleWorkflowLocale
): string {
  const zh = locale !== 'en'
  const hant = locale === 'zh-Hant'
  const run = report.trial
    ? zh
      ? hant ? `工作流程「${report.name}」的試跑` : `工作流程「${report.name}」的试跑`
      : `The trial of the workflow "${report.name}"`
    : zh
      ? `工作流程「${report.name}」`
      : `The workflow "${report.name}"`
  const ended = {
    completed: zh ? '已完成。' : ' has finished.',
    failed: zh ? (hant ? '沒有完成。' : '没有完成。') : ' did not finish.',
    canceled: zh ? '已取消。' : ' was canceled.'
  }[report.outcome]
  const own = report.toolsUsed.filter((tool) => tool.kind !== 'built_in')
  const times = (tool: Counted): string =>
    zh
      ? `${toolLabel(tool)} ${tool.calls} 次${tool.failed > 0 ? `（${tool.failed} 次${hant ? '失敗' : '失败'}）` : ''}`
      : `${toolLabel(tool)} ${tool.calls}x${tool.failed > 0 ? ` (${tool.failed} failed)` : ''}`
  return [
    `${run}${ended}`,
    ...(report.problem ? [`${zh ? '原因：' : 'Reason: '}${report.problem}`] : []),
    ...(report.claimsMark ? claimsMarkHostWords(report.claimsMark, locale) : []),
    ...(report.result ? [report.result] : []),
    ...(report.files.length > 0
      ? [`${zh ? (hant ? '檔案：' : '文件：') : 'Files: '}${report.files.join(zh ? '、' : ', ')}`]
      : []),
    ...(own.length > 0
      ? [`${zh ? '用到的工具：' : 'Tools used: '}${own.map(times).join(zh ? '、' : ', ')}`]
      : [])
  ].join('\n')
}
