// A workflow handed in as its full definition, put into the plain facts its owner reads before saying yes.
// What the plan has no field for (commands, files, messages, other computers) is said in words, never left out.
import type {
  PelagoPipelineAgentStepNode,
  PelagoPipelineDefinition,
  PelagoPipelineNode,
  PelagoPipelineStepSink
} from './pelago-pipeline-contract'
import type { SimpleWorkflowLocale } from './pelago-simple-workflow-copy'
import { planSchedule } from './pelago-simple-workflow-plan'
import type { PelagoWorkflowPlan, PelagoWorkflowPlanStep } from './pelago-workflow-plan'

type Words = {
  runsCommand: (title: string, command: string) => string
  writesFile: (path: string) => string
  sendsMessage: string
  writesMemory: string
  otherComputer: (title: string) => string
  otherWorkflow: (title: string, id: string) => string
  onlyIf: (title: string) => string
  sameTime: (title: string) => string
}

const WORDS: Readonly<Record<SimpleWorkflowLocale, Words>> = {
  zh: {
    runsCommand: (title, command) => `「${title}」会在这台电脑上运行命令：${command}`,
    writesFile: (path) => `会写入文件：${path}`,
    sendsMessage: '会把内容发到聊天软件。',
    writesMemory: '会写入记忆。',
    otherComputer: (title) => `「${title}」由另一台电脑上的伙伴完成。`,
    otherWorkflow: (title, id) => `「${title}」会运行另一个工作流程（${id}）。`,
    onlyIf: (title) => `「${title}」只有满足条件时才做其中的步骤。`,
    sameTime: (title) => `「${title}」里的步骤同时进行。`
  },
  'zh-Hant': {
    runsCommand: (title, command) => `「${title}」會在這台電腦上執行命令：${command}`,
    writesFile: (path) => `會寫入檔案：${path}`,
    sendsMessage: '會把內容發到聊天軟體。',
    writesMemory: '會寫入記憶。',
    otherComputer: (title) => `「${title}」由另一台電腦上的夥伴完成。`,
    otherWorkflow: (title, id) => `「${title}」會執行另一個工作流程（${id}）。`,
    onlyIf: (title) => `「${title}」只有滿足條件時才做其中的步驟。`,
    sameTime: (title) => `「${title}」裡的步驟同時進行。`
  },
  en: {
    runsCommand: (title, command) => `"${title}" runs a command on this computer: ${command}`,
    writesFile: (path) => `It writes a file: ${path}`,
    sendsMessage: 'It sends a message to a chat app.',
    writesMemory: 'It writes into memory.',
    otherComputer: (title) => `"${title}" is done by a partner on another computer.`,
    otherWorkflow: (title, id) => `"${title}" runs another workflow (${id}).`,
    onlyIf: (title) => `The steps in "${title}" are done only when its condition holds.`,
    sameTime: (title) => `The steps in "${title}" run at the same time.`
  }
}

const isReviewer = (node: PelagoPipelineNode | undefined): node is PelagoPipelineAgentStepNode =>
  node?.kind === 'agent_step' && node.outputMode === 'json'

export function workflowPlanOfDefinition(
  definition: PelagoPipelineDefinition,
  nameOf: (botTarget: string) => string,
  locale: SimpleWorkflowLocale
): PelagoWorkflowPlan {
  const words = WORDS[locale]
  const steps: PelagoWorkflowPlanStep[] = []
  const told = new Set<string>()
  let showOnHome = false

  const tellSinks = (sinks: readonly PelagoPipelineStepSink[] | undefined): void => {
    for (const sink of sinks ?? []) {
      switch (sink.kind) {
        case 'write_file':
          told.add(words.writesFile(sink.pathTemplate))
          break
        case 'notify_im':
          told.add(words.sendsMessage)
          break
        case 'append_memory':
          told.add(words.writesMemory)
          break
        default:
          showOnHome ||= sink.shared === true
      }
    }
  }

  const agentStep = (node: PelagoPipelineAgentStepNode): PelagoWorkflowPlanStep => {
    tellSinks(node.sinks)
    return {
      title: node.title,
      employeeBotId: node.botTarget,
      employeeName: nameOf(node.botTarget),
      task: node.promptTemplate,
      tools: node.executionMode === 'direct_http' ? ['none'] : [],
      ownTools: [],
      cautions: [],
      askOwnerAfter: false
    }
  }

  const walk = (node: PelagoPipelineNode): void => {
    switch (node.kind) {
      case 'agent_step':
        steps.push(agentStep(node))
        return
      case 'sequence':
        node.steps.forEach(walk)
        return
      case 'loop': {
        const [worker, reviewer, ...rest] = node.body
        if (worker?.kind === 'agent_step' && isReviewer(reviewer)) {
          steps.push({
            ...agentStep(worker),
            review: {
              employeeBotId: reviewer.botTarget,
              employeeName: nameOf(reviewer.botTarget),
              criteria: reviewer.promptTemplate,
              maxRounds: node.maxIterations,
              ifStillFailing: node.onExhausted === 'accept_last' ? 'use_last' : 'ask_owner'
            }
          })
          tellSinks(reviewer.sinks)
          rest.forEach(walk)
        } else {
          node.body.forEach(walk)
        }
        return
      }
      case 'gate_step': {
        const last = steps.at(-1)
        if (node.gate.kind === 'human_approval' && last) {
          steps[steps.length - 1] = { ...last, askOwnerAfter: true }
        }
        if (node.gate.kind === 'shell') {
          told.add(words.runsCommand(node.title, node.gate.command))
        }
        return
      }
      case 'parallel':
        told.add(words.sameTime(node.title))
        node.branches.forEach(walk)
        return
      case 'branch':
        told.add(words.onlyIf(node.title))
        for (const child of [...node.thenSteps, ...(node.elseSteps ?? [])]) {
          walk(child)
        }
        return
      case 'subpipeline':
        told.add(words.otherWorkflow(node.title, node.pipelineId))
        return
      case 'remote_agent_step':
        told.add(words.otherComputer(node.title))
        tellSinks(node.sinks)
    }
  }
  walk(definition.rootNode)

  return {
    goal: definition.description?.trim() || definition.name,
    steps,
    cautions: [...told],
    assumptions: [],
    questions: Object.keys(definition.defaultState),
    schedule: planSchedule(definition.schedule),
    showOnHome,
    reportInChat: true,
    maxTotalCostUsd: definition.maxTotalCostUsd
  }
}
