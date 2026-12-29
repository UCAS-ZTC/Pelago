// Pure node palette metadata, initial AST builder & dirty-snapshot serializer for PelagoPipelineComposerSheet.
import { GitBranch, GitFork, Globe, Layers, Plus, RefreshCw, ShieldCheck } from 'lucide-react'
import type { Translate } from '@/i18n/use-translate'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineSequenceNode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoDefaultStateEntry } from './PelagoPipelineDefaultStateEditor'
import {
  createDefaultAgentStep,
  type ComposerTopLevelNodeKind
} from './pelago-pipeline-step-helpers'

export const TOP_LEVEL_NODE_BUTTONS: readonly {
  kind: ComposerTopLevelNodeKind
  icon: typeof Plus
  labelKey: string
  fallback: string
}[] = [
  {
    kind: 'agent_step',
    icon: Plus,
    labelKey: 'pelago.pipelines.addAgentStep',
    fallback: 'A step for an employee'
  },
  {
    kind: 'parallel',
    icon: GitFork,
    labelKey: 'pelago.pipelines.addParallel',
    fallback: 'Several at the same time'
  },
  {
    kind: 'loop',
    icon: RefreshCw,
    labelKey: 'pelago.pipelines.addLoop',
    fallback: 'Repeat until it passes a check'
  },
  {
    kind: 'gate_step',
    icon: ShieldCheck,
    labelKey: 'pelago.pipelines.addGate',
    fallback: 'Check'
  },
  {
    kind: 'branch',
    icon: GitBranch,
    labelKey: 'pelago.pipelines.addBranchNode',
    fallback: 'Different steps by condition'
  },
  {
    kind: 'subpipeline',
    icon: Layers,
    labelKey: 'pelago.pipelines.addSubpipeline',
    fallback: 'Another workflow'
  },
  {
    kind: 'remote_agent_step',
    icon: Globe,
    labelKey: 'pelago.pipelines.addRemoteStep',
    fallback: 'Ask another team'
  }
]

export function buildInitialComposerRoot(
  editing: PelagoPipelineDefinition | null,
  t: Translate
): PelagoPipelineSequenceNode {
  if (editing) {
    return structuredClone(editing.rootNode)
  }
  // Nothing comes before the first step, so its instruction starts empty.
  const first = { ...createDefaultAgentStep(1, '$chief', t), promptTemplate: '' }
  return { id: 'root', kind: 'sequence', steps: [first] }
}

export function serializeComposerSnapshot(state: {
  name: string
  description: string
  maxTotalCostUsd: string
  maxConcurrentRuns: string
  runWorktreeId: string
  requiresWorkspace: boolean
  scheduleEnabled: boolean
  scheduleCron: string
  scheduleTimezone: string
  scheduleCatchUpMinutes: number
  scheduleSkipIfRunning: boolean
  scheduleInputEntries: readonly PelagoDefaultStateEntry[]
  defaultStateEntries: readonly PelagoDefaultStateEntry[]
  rootNode: PelagoPipelineSequenceNode
}): string {
  return JSON.stringify({
    ...state,
    scheduleInputEntries: state.scheduleInputEntries.map((e) => [e.key, e.value]),
    defaultStateEntries: state.defaultStateEntries.map((e) => [e.key, e.value])
  })
}
