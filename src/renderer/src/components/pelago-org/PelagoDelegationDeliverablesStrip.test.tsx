// @vitest-environment happy-dom
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { PelagoDelegationDeliverablesStrip } from './PelagoDelegationDeliverablesStrip'

const openReviewSpy = vi.fn().mockResolvedValue(true)

vi.mock('@/pelago-shell/pelago-engineering-review-jump', () => ({
  openWorktreeDiffInEngineeringMode: (...args: unknown[]) => openReviewSpy(...args)
}))

describe('PelagoDelegationDeliverablesStrip codeDelivery card', () => {
  it('renders branch name, diff stats, check counts, and invokes Engineering Mode review jump with assigneeBotId', async () => {
    openReviewSpy.mockClear()
    const resultJson = JSON.stringify({
      codeDelivery: {
        worktreeId: 'wt-iso-1',
        repoId: 'repo-1',
        repoName: 'pelago-demo',
        worktreePath: '/tmp/wt-iso-1',
        branch: 'feat/fix-math',
        baseRef: 'main',
        changedFileCount: 2,
        addedLines: 14,
        removedLines: 3,
        files: [
          { path: 'src/math.ts', status: 'modified', addedLines: 4, removedLines: 3 },
          { path: 'src/math.test.ts', status: 'added', addedLines: 10, removedLines: 0 }
        ],
        checks: [{ command: 'node --test', exitCode: 0 }],
        collectedAt: '2026-12-21T00:00:00.000Z'
      }
    })

    render(
      <PelagoDelegationDeliverablesStrip
        resultJson={resultJson}
        assigneeBotId="bot-dev-1"
        canOpenLocalFile
      />
    )

    expect(screen.getByText('feat/fix-math')).toBeTruthy()
    expect(screen.getByText('+14')).toBeTruthy()
    expect(screen.getByText('-3')).toBeTruthy()
    expect(screen.getByText('Checks 1/1')).toBeTruthy()

    const btn = screen.getByRole('button', { name: /Review in Engineering/i })
    fireEvent.click(btn)

    expect(openReviewSpy).toHaveBeenCalledTimes(1)
    expect(openReviewSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        bindBotId: 'bot-dev-1',
        codeDelivery: expect.objectContaining({
          worktreeId: 'wt-iso-1',
          branch: 'feat/fix-math'
        })
      })
    )
  })

  it('renders singular file count for 1 changed file and still renders verification badge alone', () => {
    const singleFile = JSON.stringify({
      codeDelivery: {
        worktreeId: 'wt-single',
        branch: 'feat/one',
        changedFileCount: 1,
        addedLines: 2,
        removedLines: 0,
        files: [{ path: 'a.ts', status: 'modified', addedLines: 2, removedLines: 0 }],
        checks: [],
        collectedAt: '2026-12-21T00:00:00.000Z'
      }
    })
    const { rerender } = render(
      <PelagoDelegationDeliverablesStrip resultJson={singleFile} canOpenLocalFile />
    )
    expect(screen.getByText('1 file')).toBeTruthy()

    const verificationOnly = JSON.stringify({
      verification: { verdict: 'verified', groundedCount: 3, totalClaims: 3 }
    })
    rerender(<PelagoDelegationDeliverablesStrip resultJson={verificationOnly} />)
    expect(screen.getByText(/3\/3/)).toBeTruthy()
  })
})
