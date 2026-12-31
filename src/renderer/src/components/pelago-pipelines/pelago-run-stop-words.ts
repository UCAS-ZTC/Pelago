// Why a run is not going on, in plain words: what happened, what is already done, and what the owner can do now.
import type { Translate } from '@/i18n/use-translate'
import type {
  PelagoPipelineRun,
  PelagoPipelineStepExecution
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { formatLocalizedPipelineRunError } from './pelago-pipeline-localized-messages'
import { workflowCheckReason } from './pelago-workflow-check-reason'

export type RunStopWords = {
  what: string
  /** The reviewer's or the program's own words, where the first line does not hold them. */
  why: string | null
  next: string
}

const LOOP_FAILED_RE = /^Loop "[\s\S]+?" exhausted (\d+) iterations: ([\s\S]*)$/
const GATE_FAILED_RE = /^Gate "([\s\S]+?)" failed: ([\s\S]+)$/
const RUN_TIME_RE = /^Pipeline run exceeded maxDurationMs \((\d+)ms\)\.$/
const STEP_TIME_RE = /(?:Step timed out|exceeded timeout)/
const COST_RE = /^Pipeline cost \$[0-9.]+ reached maxTotalCostUsd \(\$([0-9.]+)\)\.$/
const PAUSED_RE = /cannot run because bot "([\s\S]+?)" is paused\.$/
const GONE_RE = /^Step "([\s\S]+?)" target bot not found: /
const NO_MODEL_RE =
  /^No authorized, healthy model|no Model Routing Center HTTP route|modelNotSelected|No model (?:is )?(?:selected|configured)/i
const EMPLOYEE_BUDGET_RE = /^Bot "([\s\S]+?)" hit budget hard cap/
const REJECTED_RE = /^(?:Gate rejected by owner\.$|Gate rejected: )/
const CANCELED_RE = /^(?:Canceled by owner\.?|Pipeline run canceled\.)$/

const minutes = (ms: number): number => Math.max(1, Math.round(ms / 60_000))

const goOn = (t: Translate): string =>
  t(
    'pelago.pipelines.stop.nextGoOn',
    'Go on from the step that failed; what is done is not done again.'
  )

/** A run that has ended without its result, also when only its report is at hand. */
export function endedRunWords(
  run: Pick<PelagoPipelineRun, 'status' | 'errorMessage'>,
  t: Translate
): RunStopWords {
  const error = run.errorMessage?.trim() ?? ''
  const match = (pattern: RegExp): RegExpExecArray | null => pattern.exec(error)
  const loop = match(LOOP_FAILED_RE)
  if (loop) {
    return {
      what: t(
        'pelago.pipelines.stop.failedRounds',
        'The check was done {{count}} times and never passed',
        {
          count: Number(loop[1])
        }
      ),
      why: workflowCheckReason(loop[2] ?? '', t),
      next: t(
        'pelago.pipelines.stop.nextChangeCheck',
        'Go on from the step that failed to try again, or change what the check asks for.'
      )
    }
  }
  const gate = match(GATE_FAILED_RE)
  if (gate) {
    return {
      what: t('pelago.pipelines.stop.failedCheck', 'The check “{{title}}” did not pass', {
        title: gate[1] ?? ''
      }),
      why: workflowCheckReason(gate[2] ?? '', t),
      next: goOn(t)
    }
  }
  const runTime = match(RUN_TIME_RE)
  if (runTime || STEP_TIME_RE.test(error)) {
    return {
      what: runTime
        ? t('pelago.pipelines.stop.runTime', 'It took longer than the {{count}} minutes allowed', {
            count: minutes(Number(runTime[1]))
          })
        : t('pelago.pipelines.stop.stepTime', 'A step took longer than allowed and was stopped'),
      why: null,
      next: t(
        'pelago.pipelines.stop.nextTime',
        'Go on from the step that failed; it gets its full time again. If this happens often, ask an employee to split that step in two.'
      )
    }
  }
  const cost = match(COST_RE)
  if (cost) {
    return {
      what: t('pelago.pipelines.stop.cost', 'It reached its limit of ${{cap}} for one run', {
        cap: cost[1] ?? ''
      }),
      why: null,
      // A run at its limit cannot be continued; the host refuses it.
      next: t(
        'pelago.pipelines.stop.nextCost',
        'Raise the limit in this workflow (“Edit it myself”, More settings), then run it again. It starts from the beginning.'
      )
    }
  }
  const paused = match(PAUSED_RE)
  if (paused) {
    return {
      what: t('pelago.pipelines.stop.paused', '{{name}} is paused and could not do the step', {
        name: paused[1] ?? ''
      }),
      why: null,
      next: t(
        'pelago.pipelines.stop.nextPaused',
        'Resume {{name}}, then go on from the step that failed. Or give the step to somebody else.',
        { name: paused[1] ?? '' }
      )
    }
  }
  const gone = match(GONE_RE)
  if (gone) {
    return {
      what: t('pelago.pipelines.stop.gone', 'Nobody is there for the step “{{title}}”', {
        title: gone[1] ?? ''
      }),
      why: null,
      next: t(
        'pelago.pipelines.stop.nextGone',
        'Give the step to another employee, then go on from the step that failed.'
      )
    }
  }
  const budget = match(EMPLOYEE_BUDGET_RE)
  if (budget) {
    return {
      what: t('pelago.pipelines.stop.budget', '{{name}} has used up the budget', {
        name: budget[1] ?? ''
      }),
      why: null,
      next: t(
        'pelago.pipelines.stop.nextBudget',
        'Raise the budget of {{name}} or wait until it starts anew, then go on from the step that failed.',
        { name: budget[1] ?? '' }
      )
    }
  }
  if (NO_MODEL_RE.test(error)) {
    return {
      what: t('pelago.pipelines.stop.noModel', 'No AI model was available for this step'),
      why: null,
      next: t(
        'pelago.pipelines.stop.nextNoModel',
        'Connect a model or check the ones you have in Model Routing Center, then go on from the step that failed.'
      )
    }
  }
  if (REJECTED_RE.test(error)) {
    return {
      what: t('pelago.pipelines.stop.rejected', 'You did not agree, so it was stopped'),
      why: error.startsWith('Gate rejected: ') ? error.slice('Gate rejected: '.length) : null,
      next: goOn(t)
    }
  }
  if (CANCELED_RE.test(error)) {
    return {
      what: t('pelago.pipelines.stop.canceled', 'It was stopped by hand'),
      why: null,
      next: goOn(t)
    }
  }
  return {
    what:
      run.status === 'canceled'
        ? t('pelago.pipelines.stop.canceledOther', 'It was stopped')
        : t('pelago.pipelines.stop.other', 'A step could not be done'),
    why: error ? formatLocalizedPipelineRunError(t, error) : null,
    next: goOn(t)
  }
}

/** The host sent the step back once for a tool it had to use; going on then means doing the step again. */
export function stopsForUnusedTool(
  run: Pick<PelagoPipelineRun, 'pausedReason' | 'cursor'>
): boolean {
  return (
    run.pausedReason === 'gate_escalated' &&
    !run.cursor.escalatedLoopNodeId &&
    !run.cursor.pendingGateStepExecId
  )
}

function waitingWords(
  run: PelagoPipelineRun,
  steps: readonly PelagoPipelineStepExecution[],
  t: Translate
): RunStopWords {
  switch (run.pausedReason) {
    case 'gate_escalated': {
      const loopId = run.cursor.escalatedLoopNodeId
      if (stopsForUnusedTool(run)) {
        return {
          what: t(
            'pelago.pipelines.stop.toolNotUsed',
            'A tool that had to be used was not used, so it waits for you'
          ),
          why: null,
          next: t(
            'pelago.pipelines.stop.nextToolNotUsed',
            'Have the step done again, or stop this run. What the employee wrote without the tool is not used.'
          )
        }
      }
      const rounds = loopId ? (run.cursor.loopIterations[loopId] ?? 0) : 0
      const check = steps.findLast((step) => step.gateResult && !step.gateResult.passed)
      const feedback = run.cursor.lastFeedback ?? check?.gateResult?.reason ?? ''
      const found = check?.feedback && feedback.includes(check.feedback) ? check.gateResult : null
      return {
        what:
          rounds > 1
            ? t(
                'pelago.pipelines.stop.waitsAfterRounds',
                'The check was done {{count}} times and never passed, so it waits for you',
                { count: rounds }
              )
            : t(
                'pelago.pipelines.stop.waitsAfterCheck',
                'A check did not pass, so it waits for you'
              ),
        why: workflowCheckReason(feedback, t, found),
        next: loopId
          ? t(
              'pelago.pipelines.stop.nextWaits',
              'Use the last version as it is, say what should be better and have it done again, or stop this run.'
            )
          : t('pelago.pipelines.stop.nextWaitsOnce', 'Use the result as it is, or stop this run.')
      }
    }
    case 'owner_paused':
      return {
        what: t('pelago.pipelines.stop.pausedByYou', 'You paused it'),
        why: null,
        next: t('pelago.pipelines.stop.nextResume', 'Press “Go on” whenever you like.')
      }
    case 'interrupted':
      return {
        what: t('pelago.pipelines.stop.interrupted', 'Pelago was closed while it was running'),
        why: null,
        next: t(
          'pelago.pipelines.stop.nextInterrupted',
          'Press “Go on”. The step that was under way is done again, finished ones are not.'
        )
      }
    case 'budget_locked':
      return {
        what: t('pelago.pipelines.stop.budgetLocked', 'The budget is used up'),
        why: null,
        next: t('pelago.pipelines.stop.nextBudgetLocked', 'Raise the budget, then press “Go on”.')
      }
    default: {
      const ask = steps.findLast((step) => step.status === 'input-required' && step.gateResult)
      return {
        what: ask
          ? t('pelago.pipelines.stop.asksYou', 'It stopped as planned and asks you: {{title}}', {
              title: ask.nodeTitle
            })
          : t('pelago.pipelines.stop.asks', 'It stopped as planned and waits for your OK'),
        why: null,
        next: t(
          'pelago.pipelines.stop.nextAsks',
          'Look at the result below. Agree and it goes on; disagree and it ends here.'
        )
      }
    }
  }
}

/** Null while it runs and once it is finished. */
export function runStopWords(
  run: PelagoPipelineRun,
  steps: readonly PelagoPipelineStepExecution[],
  t: Translate
): RunStopWords | null {
  switch (run.status) {
    case 'failed':
    case 'canceled':
      return endedRunWords(run, t)
    case 'input-required':
      return waitingWords(run, steps, t)
    default:
      return null
  }
}

/** Names of the steps whose work is finished and kept, each once. */
export function stepsDone(steps: readonly PelagoPipelineStepExecution[]): string[] {
  const done = steps.filter(
    (step) =>
      (step.nodeKind === 'agent_step' ||
        step.nodeKind === 'remote_agent_step' ||
        step.nodeKind === 'subpipeline') &&
      step.status === 'completed'
  )
  return [...new Set(done.map((step) => step.nodeTitle))]
}
