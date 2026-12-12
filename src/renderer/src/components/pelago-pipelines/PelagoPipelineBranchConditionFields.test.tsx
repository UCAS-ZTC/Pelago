// @vitest-environment happy-dom
import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { PelagoPipelineBranchNode } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoPipelineBranchConditionFields } from './PelagoPipelineBranchConditionFields'

afterEach(cleanup)

function Harness({
  initial,
  onLatest
}: {
  initial: PelagoPipelineBranchNode
  onLatest: (n: PelagoPipelineBranchNode) => void
}) {
  const [node, setNode] = useState(initial)
  return (
    <PelagoPipelineBranchConditionFields
      node={node}
      onChange={(next) => {
        setNode(next)
        onLatest(next)
      }}
    />
  )
}

function makeBranch(when: PelagoPipelineBranchNode['when']): PelagoPipelineBranchNode {
  return {
    id: 'branch_1',
    kind: 'branch',
    title: 'Risk Branch',
    when,
    thenSteps: [
      {
        id: 'step_1',
        kind: 'agent_step',
        title: 'Escalate',
        botTarget: '$chief',
        promptTemplate: 'go'
      }
    ]
  }
}

describe('PelagoPipelineBranchConditionFields', () => {
  it('preserves trailing commas while typing multi-item `in` lists', () => {
    let latest = makeBranch({ path: 'prev.level', op: 'in', value: [] })
    render(<Harness initial={latest} onLatest={(n) => (latest = n)} />)

    const valueInput = screen.getByPlaceholderText('a, b, c') as HTMLInputElement
    fireEvent.focus(valueInput)
    fireEvent.change(valueInput, { target: { value: 'high,' } })
    expect(valueInput.value).toBe('high,')

    fireEvent.change(valueInput, { target: { value: 'high, critical' } })
    expect(valueInput.value).toBe('high, critical')
    expect('value' in latest.when ? latest.when.value : null).toEqual(['high', 'critical'])
  })

  it('preserves intermediate decimal strings like 0.0 while typing 0.05', () => {
    let latest = makeBranch({ path: 'prev.score', op: '>=', value: 0 })
    render(<Harness initial={latest} onLatest={(n) => (latest = n)} />)

    const valueInput = screen.getByPlaceholderText('high') as HTMLInputElement
    fireEvent.focus(valueInput)
    fireEvent.change(valueInput, { target: { value: '0.0' } })
    expect(valueInput.value).toBe('0.0')

    fireEvent.change(valueInput, { target: { value: '0.05' } })
    expect(valueInput.value).toBe('0.05')
    expect('value' in latest.when ? latest.when.value : null).toBe(0.05)
  })
})
