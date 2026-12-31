// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { AddRepoLocalStartStep } from './AddRepoStartSteps'
import { getAddRepoLocalStartActions } from './add-repo-local-start-actions'

vi.mock('../../host-admission/ssh/AddRemoteHostDialog', () => ({
  AddRemoteHostDialog: () => null
}))

afterEach(() => {
  cleanup()
})

describe('PelagoWorkspaceRemoteQuickPanel server SSH host guidance', () => {
  it('shows server SSH guidance in the Remote tab when offersServerSshHosts is true while keeping Local actions enabled', () => {
    const { secondaryActions } = getAddRepoLocalStartActions({
      onBrowse: vi.fn(),
      onOpenCloneStep: vi.fn(),
      onOpenRemoteStep: vi.fn(),
      onOpenCreateStep: vi.fn(),
      browseHostKind: 'runtime',
      offersServerSshHosts: true
    })
    expect(secondaryActions.every((a) => !a.disabled)).toBe(true)

    const { rerender } = render(
      <Dialog open>
        <DialogContent>
          <AddRepoLocalStartStep
            repoCount={1}
            isAdding={false}
            addProjectBusyLabel={null}
            nestedScanInProgress={false}
            nestedScanId={null}
            initialTab="remote"
            browseHostKind="runtime"
            offersServerSshHosts
            onBrowse={vi.fn()}
            onOpenCloneStep={vi.fn()}
            onOpenRemoteStep={vi.fn()}
            onOpenCreateStep={vi.fn()}
            onStopNestedScan={vi.fn()}
          />
        </DialogContent>
      </Dialog>
    )

    expect(screen.getByText(/Project on this server's SSH host/i)).toBeTruthy()
    expect(
      screen.getByText(
        /Not available from a server\. Add the SSH host on this computer to open its projects\./i
      )
    ).toBeTruthy()

    rerender(
      <Dialog open>
        <DialogContent>
          <AddRepoLocalStartStep
            repoCount={1}
            isAdding={false}
            addProjectBusyLabel={null}
            nestedScanInProgress={false}
            nestedScanId={null}
            initialTab="remote"
            browseHostKind="local"
            offersServerSshHosts={false}
            onBrowse={vi.fn()}
            onOpenCloneStep={vi.fn()}
            onOpenRemoteStep={vi.fn()}
            onOpenCreateStep={vi.fn()}
            onStopNestedScan={vi.fn()}
          />
        </DialogContent>
      </Dialog>
    )

    expect(screen.queryByText(/Project on this server's SSH host/i)).toBeNull()
  })
})
