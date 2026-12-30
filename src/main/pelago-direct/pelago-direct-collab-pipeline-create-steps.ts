// Looks up everybody and every tool a plan names, for `pipeline_create`. A plan that cannot work is refused at
// once with what is really there, so that it is put right in the same turn.
import type { Bot } from '../../shared/bot-types'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type {
  SimpleWorkflowLocale,
  SimpleWorkflowStepInput
} from '../../shared/ztc-bots/pelago-simple-workflow'
import { asksBySheet } from '../../shared/ztc-bots/pelago-governed-engines'
import { resolveEffectiveWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import type { PelagoWorkflowOwnTool } from '../../shared/ztc-bots/pelago-workflow-plan'
import type { WorkflowToolGrant } from '../bots/pelago-pipelines/pelago-pipeline-draft-store'
import { canCountToolCalls } from '../bots/pelago-pipelines/pelago-pipeline-journal-tool-uses'
import {
  configuredServerNames,
  readInstalledOwnTools,
  resolveOwnTools,
  speaksOf,
  unnamedToolText,
  type InstalledOwnTools,
  type OwnToolRequest
} from '../bots/pelago-pipelines/pelago-workflow-own-tools'
import { readZtcSharedDefaults } from '../bots/ztc-shared/ztc-shared-defaults-and-skills'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { CreateCollabPipelineInput } from './pelago-direct-collab-pipeline-create-args'
import { resolveEmployeeByName } from './pelago-direct-collab-pipeline-create-format'

type Notes = {
  noWeb: (employee: string, step: number) => string
  alwaysAsked: (operation: string) => string
  asksEachTime: string
  mayStop: (employee: string) => string
  notCounted: (employee: string) => string
  program: (name: string) => string
}

const NOTES: Readonly<Record<SimpleWorkflowLocale, Notes>> = {
  zh: {
    noWeb: (employee, step) =>
      `「${employee}」没有开启联网，做不了第 ${step} 步，未保存任何方案。请换一位能联网的员工，或请老板先在这位员工的设置里开启联网。`,
    alwaysAsked: (operation) => `「${operation}」做了就撤不回，每次用到都会单独问你。`,
    asksEachTime: '你开着「每一步都要批准」，所以流程里调用你的工具时仍会逐次问你。',
    mayStop: (employee) =>
      `「${employee}」用的是外部程序，后台运行时调用你的工具可能会停下来等你在它的对话里同意。`,
    notCounted: (employee) => `「${employee}」用的外部程序不报告调用了什么，所以无法核对它是否真的用了你的工具。`,
    program: (name) => `运行程序「${name}」时，可能会按平时的规则先问你。`
  },
  'zh-Hant': {
    noWeb: (employee, step) =>
      `「${employee}」沒有開啟連網，做不了第 ${step} 步，未儲存任何方案。請換一位能連網的員工，或請老闆先在這位員工的設定裡開啟連網。`,
    alwaysAsked: (operation) => `「${operation}」做了就撤不回，每次用到都會單獨問你。`,
    asksEachTime: '你開著「每一步都要批准」，所以流程裡呼叫你的工具時仍會逐次問你。',
    mayStop: (employee) =>
      `「${employee}」用的是外部程式，背景執行時呼叫你的工具可能會停下來等你在它的對話裡同意。`,
    notCounted: (employee) => `「${employee}」用的外部程式不報告呼叫了什麼，所以無法核對它是否真的用了你的工具。`,
    program: (name) => `執行程式「${name}」時，可能會按平時的規則先問你。`
  },
  en: {
    noWeb: (employee, step) =>
      `Web access is off for "${employee}", so they cannot do step ${step}; no plan was saved. Give the step to somebody with web access, or ask the owner to turn it on in that employee's settings.`,
    alwaysAsked: (operation) => `"${operation}" cannot be undone, so you are asked each time.`,
    asksEachTime: 'You approve every action yourself, so each call to your tools in this workflow still asks you.',
    mayStop: (employee) =>
      `"${employee}" runs on an outside program. In the background it may stop at a call to your tools and wait for your yes in its own chat.`,
    notCounted: (employee) =>
      `The outside program "${employee}" runs on does not report its calls, so nobody can check that it really used your tools.`,
    program: (name) => `Running "${name}" may ask you first, by the usual rules.`
  }
}

function notesOnTools(
  bot: Bot,
  tools: readonly PelagoWorkflowOwnTool[],
  policy: PelagoGovernancePolicy,
  words: Notes
): string[] {
  const called = tools.some((tool) => tool.kind === 'mcp')
  // On these the host answers for the tools, and a yes to the plan holds; other programs ask in their chat.
  const outside = !asksBySheet(bot.agent)
  return [
    ...(called && !outside && policy === 'approval' ? [words.asksEachTime] : []),
    ...(called && outside && bot.permissionMode !== 'full-access' ? [words.mayStop(bot.name)] : []),
    ...(tools.some((tool) => tool.mustUse) && !canCountToolCalls(bot.agent)
      ? [words.notCounted(bot.name)]
      : []),
    ...tools.filter((tool) => tool.kind === 'program').map((tool) => words.program(tool.name))
  ]
}

export async function resolvePlanSteps(
  runtime: OrcaRuntimeService,
  input: CreateCollabPipelineInput,
  locale: SimpleWorkflowLocale
): Promise<{
  steps: SimpleWorkflowStepInput[]
  grants: WorkflowToolGrant[]
  /** What the owner should know and the employee may not have said. */
  notes: string[]
}> {
  const bots = runtime.bots.list()
  const words = NOTES[locale]
  const people = input.steps.map((step) => ({
    step,
    worker: resolveEmployeeByName(bots, step.employee, locale),
    reviewer: step.review ? resolveEmployeeByName(bots, step.review.employee, locale) : null
  }))
  const defaults = await readZtcSharedDefaults().catch(() => null)
  people.forEach(({ step, worker }, index) => {
    const needsWeb = step.tools?.some((tool) => tool === 'web' || tool === 'browser')
    if (needsWeb && !resolveEffectiveWebAccessPolicy(defaults, worker).enabled) {
      throw new Error(words.noWeb(worker.name, index + 1))
    }
  })

  // Each employee's servers are started once, however many steps they have.
  const installed = new Map<string, Promise<InstalledOwnTools>>()
  const installedFor = (bot: Bot): Promise<InstalledOwnTools> => {
    const known = installed.get(bot.id) ?? readInstalledOwnTools(runtime, bot)
    installed.set(bot.id, known)
    return known
  }

  const grants: WorkflowToolGrant[] = []
  const notes = new Set<string>()
  const configured = new Map<string, Promise<readonly string[]>>()
  const configuredFor = (bot: Bot): Promise<readonly string[]> => {
    const known = configured.get(bot.id) ?? configuredServerNames(bot)
    configured.set(bot.id, known)
    return known
  }
  const ownToolsOf = async (part: {
    worker: Bot
    requested: readonly OwnToolRequest[]
    /** Where the part stands in the request, and the node its calls will come from. */
    at: string
    nodeId: string
    words: string
  }): Promise<PelagoWorkflowOwnTool[]> => {
    const { worker, requested, at } = part
    const resolved =
      requested.length === 0
        ? null
        : await resolveOwnTools({
            employee: worker,
            at: `${at}.own_tools`,
            requested,
            installed: await installedFor(worker),
            words: part.words
          })
    const unnamed = (await configuredFor(worker)).filter(
      (name) =>
        speaksOf(part.words, name) &&
        !requested.some((tool) => tool.name.trim().toLowerCase() === name.toLowerCase())
    )
    if (unnamed.length > 0) {
      throw new Error(unnamedToolText(at, unnamed, await installedFor(worker)))
    }
    if (!resolved) {
      return []
    }
    grants.push(...resolved.grants.map((grant) => ({ ...grant, nodeId: part.nodeId })))
    const told = [
      ...resolved.alwaysAsked.map(words.alwaysAsked),
      ...notesOnTools(worker, resolved.ownTools, defaults?.governancePolicy ?? 'approval', words)
    ]
    told.forEach((note) => notes.add(note))
    return resolved.ownTools
  }

  const steps: SimpleWorkflowStepInput[] = []
  for (const [index, { step, worker, reviewer }] of people.entries()) {
    steps.push({
      employeeBotId: worker.id,
      employeeName: worker.name,
      task: step.task,
      title: step.title,
      how: step.how,
      tools: step.tools,
      ownTools: await ownToolsOf({
        worker,
        requested: step.ownTools,
        at: `steps[${index}]`,
        // The builder names the nodes after the step's number.
        nodeId: `step-${index + 1}`,
        words: [step.task, step.how ?? '', step.title ?? ''].join('\n')
      }),
      cautions: step.cautions,
      // On an outside program the main agent is that program; a plain call would be somebody else.
      plainCall: worker.agent === 'pelago-direct',
      askOwnerAfter: step.askOwnerAfter === true,
      ...(step.review && reviewer
        ? {
            review: {
              employeeBotId: reviewer.id,
              employeeName: reviewer.name,
              criteria: step.review.criteria,
              maxRounds: step.review.maxRounds,
              ifStillFailing: step.review.ifStillFailing,
              ownTools: await ownToolsOf({
                worker: reviewer,
                requested: step.review.ownTools,
                at: `steps[${index}].review`,
                nodeId: `step-${index + 1}-review`,
                words: step.review.criteria
              })
            }
          }
        : {})
    })
  }
  return { steps, grants, notes: [...notes] }
}
