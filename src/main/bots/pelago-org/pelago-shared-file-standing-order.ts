// A scheduled task or a workflow whose own text names a file to be written each time is the owner's standing order for
// that file: it is written again although somebody opened and saved it since. What stood there is kept for undo.
import { basename } from 'node:path'
import { isFinalAutomationRunStatus } from '../../../shared/automations/history/automation-run'
import { findPipelineNodePromptById } from '../../../shared/ztc-bots/pelago-pipeline-step-title'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { mainSessionOf } from '../pelago-model-routing/pelago-model-subrun-slots'
import { stepOfSession } from '../pelago-pipelines/pelago-pipeline-tool-record'
import { escapeRegex, textMentionsToken } from './pelago-owner-said-so-clauses'

const ZH_WRITES =
  '\\u66f4\\u65b0|\\u8986\\u76d6|\\u8986\\u84cb|\\u91cd\\u5199|\\u91cd\\u5beb|\\u5199\\u5165|\\u5beb\\u5165|\\u5199\\u5230|' +
  '\\u5beb\\u5230|\\u5199\\u8fdb|\\u5beb\\u9032|\\u5199\\u6210|\\u5beb\\u6210|\\u4fdd\\u5b58|\\u5b58\\u6210|\\u5b58\\u4e3a|' +
  '\\u5b58\\u70ba|\\u5b58\\u5230|\\u5b58\\u8fdb|\\u5b58\\u9032|\\u751f\\u6210|\\u5bfc\\u51fa|\\u532f\\u51fa|\\u8f93\\u51fa|' +
  '\\u8f38\\u51fa|\\u66ff\\u6362|\\u66ff\\u63db|\\u653e\\u5230|\\u653e\\u8fdb|\\u653e\\u9032|\\u590d\\u5236\\u5230|\\u8907\\u88fd\\u5230|' +
  '\\u5237\\u65b0|\\u91cd\\u65b0\\u751f\\u6210'
const EN_WRITES =
  '\\b(?:updat|overwrit|rewrit|writ|sav|generat|export|replac|refresh|creat|produc|stor|cop(?:y|ie)|put)(?:e|es|ing|s)?\\b'
/** Between the verb and the file only a few small words, as in "update the file report.csv" and "save it as report.csv". */
const NEAR = '[^\\n,;.!?\\u3002\\uff0c\\uff1b]{0,40}?'
const EN_TO = '\\b(?:to|into|as|called|named)\\s+'
const HELD_BACK_RE =
  /\u4e0d\u8981|\u522b|\u5225|\u4e0d\u7528|\u4e0d\u5f97|\u4e0d\u80fd|\u5207\u52ff|\u52ff|\b(?:don'?t|do\s+not|never|without|not\s+to)\b/i
/** The text of it, up to where the next thing is said. */
const SENTENCE_END_RE = /[\n;!?\u3002\uff1b\uff01\uff1f]|\.(?=\s|$)/

/** Whether the text orders this file to be written, and not only read. */
export function namesFileToWrite(text: string, absPath: string): boolean {
  const name = basename(absPath)
  const file = `["'\\x60\\u201c\\u300c]?(?:[^\\s"'\\x60\\u201c\\u300c]*[\\\\/])?${escapeRegex(name)}`
  const orders = [
    new RegExp(`(?:${ZH_WRITES})\\s*(?:\\u6587\\u4ef6|\\u6a94\\u6848|\\u8868\\u683c)?\\s*${file}`, 'i'),
    new RegExp(`(?:\\u628a|\\u5c06|\\u5c07)\\s*${file}["'\\x60\\u201d\\u300d]?\\s*(?:\\u91cd\\u65b0|\\u5168\\u90e8|\\u4e5f|\\u90fd|\\u76f4\\u63a5)?(?:${ZH_WRITES})`, 'i'),
    new RegExp(`${EN_WRITES}\\s+(?:the\\s+(?:file\\s+)?|file\\s+)?${file}`, 'i'),
    new RegExp(`${EN_WRITES}${NEAR}${EN_TO}(?:the\\s+)?(?:file\\s+)?${file}`, 'i')
  ]
  return text
    .split(SENTENCE_END_RE)
    .some(
      (sentence) =>
        textMentionsToken(sentence, name) &&
        !HELD_BACK_RE.test(sentence) &&
        orders.some((order) => order.test(sentence))
    )
}

/** What the scheduled task or the workflow step says that this chat works on now; null for every other chat. */
async function standingTextOf(runtime: OrcaRuntimeService, sessionId: string): Promise<string | null> {
  const chat = mainSessionOf(sessionId)
  const step = stepOfSession(chat)
  if (step) {
    const definition = await runtime.pelagoPipelines.store().getDefinitionForRun(step.runId)
    return definition ? (findPipelineNodePromptById(definition.rootNode, step.nodeId) ?? null) : null
  }
  const run = runtime
    .listAutomationRuns()
    .find((entry) => entry.chatSessionId === chat && !isFinalAutomationRunStatus(entry.status))
  const task = run && runtime.requireStore().listAutomations?.().find(({ id }) => id === run.automationId)
  return task?.prompt ?? null
}

export async function isStandingOrderFor(
  runtime: OrcaRuntimeService,
  sessionId: string,
  absPath: string
): Promise<boolean> {
  try {
    const text = await standingTextOf(runtime, sessionId)
    return text !== null && namesFileToWrite(text, absPath)
  } catch {
    return false
  }
}
