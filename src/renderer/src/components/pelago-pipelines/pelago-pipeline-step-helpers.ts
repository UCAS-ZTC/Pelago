// Pure node factory & list-ordering helpers for the Pelago SOP Pipeline visual composer.
import type { Translate } from '@/i18n/use-translate'
import type {
  PelagoPipelineAgentStepNode,
  PelagoPipelineNode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'

const LOOP_EXHAUST_MODES = ['fail', 'escalate', 'accept_last'] as const

export function parseExhaustMode(raw: string): 'fail' | 'escalate' | 'accept_last' {
  return LOOP_EXHAUST_MODES.find((m) => m === raw) ?? 'escalate'
}

export function reorderList<T>(items: readonly T[], idx: number, delta: -1 | 1): T[] {
  const targetIdx = idx + delta
  if (targetIdx < 0 || targetIdx >= items.length) {
    return [...items]
  }
  const copy = [...items]
  const [moved] = copy.splice(idx, 1)
  copy.splice(targetIdx, 0, moved)
  return copy
}

let nodeIdSeq = 0

export function nextPelagoNodeId(prefix: string): string {
  nodeIdSeq += 1
  return `${prefix}_${Date.now().toString(36)}_${nodeIdSeq}`
}

export function createDefaultAgentStep(
  index: number,
  defaultTarget = '$chief',
  t?: Translate
): PelagoPipelineAgentStepNode {
  return {
    id: nextPelagoNodeId(`step${index}`),
    kind: 'agent_step',
    title: t
      ? t('pelago.pipelines.defaultStepTitle', 'Step {{n}}', { n: index })
      : `Step ${index}`,
    botTarget: defaultTarget,
    executionMode: 'auto',
    outputMode: 'text',
    promptTemplate: t
      ? t(
          'pelago.pipelines.defaultStepPrompt',
          'Continue from the result of the step before: {{prev.summary}}'
        )
      : 'Continue from the result of the step before: {{prev.summary}}'
  }
}

export type ComposerTopLevelNodeKind =
  | 'agent_step'
  | 'parallel'
  | 'loop'
  | 'gate_step'
  | 'branch'
  | 'subpipeline'
  | 'remote_agent_step'
  | 'sequence'

export function collectAllPipelineNodeIds(node: PelagoPipelineNode): Set<string> {
  const ids = new Set<string>()
  const walk = (n: PelagoPipelineNode) => {
    ids.add(n.id)
    if (n.kind === 'sequence') {
      n.steps.forEach(walk)
    } else if (n.kind === 'parallel') {
      n.branches.forEach(walk)
    } else if (n.kind === 'loop') {
      n.body.forEach(walk)
    } else if (n.kind === 'branch') {
      n.thenSteps.forEach(walk)
      n.elseSteps?.forEach(walk)
    }
  }
  walk(node)
  return ids
}

/** The first step, in running order, that doesn't say what to do. */
export function stepWithoutWords(node: PelagoPipelineNode): PelagoPipelineNode | null {
  if (node.kind === 'agent_step' || node.kind === 'remote_agent_step') {
    return node.promptTemplate.trim() ? null : node
  }
  const inner =
    node.kind === 'sequence'
      ? node.steps
      : node.kind === 'parallel'
        ? node.branches
        : node.kind === 'loop'
          ? node.body
          : node.kind === 'branch'
            ? [...node.thenSteps, ...(node.elseSteps ?? [])]
            : []
  for (const step of inner) {
    const found = stepWithoutWords(step)
    if (found) {
      return found
    }
  }
  return null
}

export function createComposerTopLevelNode(
  kind: ComposerTopLevelNodeKind,
  nextIndex: number,
  t: Translate
): PelagoPipelineNode {
  if (kind === 'agent_step') {
    return createDefaultAgentStep(nextIndex, '$chief', t)
  }
  if (kind === 'branch') {
    return {
      id: nextPelagoNodeId('branch'),
      kind: 'branch',
      title: t('pelago.pipelines.newBranchTitle', 'Conditional Branch'),
      when: { path: 'prev.risk', op: '=', value: 'high' },
      thenSteps: [createDefaultAgentStep(1, '$chief', t)]
    }
  }
  if (kind === 'subpipeline') {
    return {
      id: nextPelagoNodeId('sub'),
      kind: 'subpipeline',
      title: t('pelago.pipelines.newSubpipelineTitle', 'Run Sub-workflow'),
      pipelineId: '',
      inheritWorktree: true
    }
  }
  if (kind === 'remote_agent_step') {
    return {
      id: nextPelagoNodeId('a2a'),
      kind: 'remote_agent_step',
      title: t('pelago.pipelines.newRemoteStepTitle', 'Remote A2A Agent'),
      peerId: '',
      promptTemplate: t(
        'pelago.pipelines.defaultRemotePrompt',
        'Analyze and return structured claims for: {{prev.summary}}'
      )
    }
  }
  if (kind === 'parallel') {
    return {
      id: nextPelagoNodeId('par'),
      kind: 'parallel',
      title: t('pelago.pipelines.newParallelTitle', 'Parallel Fan-Out'),
      joinPolicy: 'all',
      branches: [createDefaultAgentStep(1, '$chief', t), createDefaultAgentStep(2, '$chief', t)]
    }
  }
  if (kind === 'sequence') {
    return {
      id: nextPelagoNodeId('seq'),
      kind: 'sequence',
      title: t('pelago.pipelines.newSequenceTitle', 'Step Sequence'),
      steps: [createDefaultAgentStep(1, '$chief', t)]
    }
  }
  if (kind === 'loop') {
    return {
      id: nextPelagoNodeId('loop'),
      kind: 'loop',
      title: t('pelago.pipelines.newLoopTitle', 'Maker-Checker Loop'),
      maxIterations: 2,
      onExhausted: 'escalate',
      injectFeedback: true,
      body: [
        createDefaultAgentStep(1, '$chief', t),
        {
          id: nextPelagoNodeId('gate'),
          kind: 'gate_step',
          title: t('pelago.pipelines.presetGrounding90', 'At least 90% of conclusions have a source'),
          gate: { kind: 'grounding', minGroundingRate: 0.9, requireSchemaValid: true },
          onFail: 'loop_continue'
        }
      ]
    }
  }
  return {
    id: nextPelagoNodeId('gate'),
    kind: 'gate_step',
    title: t('pelago.pipelines.presetApproval', 'Founder Approval Gate'),
    gate: {
      kind: 'human_approval',
      title: t('pelago.pipelines.approvalTitleDefault', 'Approve before continuing'),
      promptTemplate: '{{prev.summary}}'
    },
    onFail: 'pause'
  }
}
