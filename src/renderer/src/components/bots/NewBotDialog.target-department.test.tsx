// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  openBotTemplates: vi.fn()
}))

vi.mock('./templates/bot-templates-open', () => ({
  openBotTemplates: (...args: unknown[]) => mocks.openBotTemplates(...args)
}))
vi.mock('@/store', () => ({
  useAppStore: (selector: (s: { activeModal: string }) => unknown) =>
    selector({ activeModal: 'none' })
}))
vi.mock('@/lib/bot-catalog', () => ({
  useHostBots: () => []
}))
vi.mock('@/lib/bot-host-status', () => ({
  useBotHostHas: () => true
}))
vi.mock('@/components/new-workspace/type-ahead/manage-settings-navigation', () => ({
  useManageHostsSettingsAction: () => vi.fn()
}))
vi.mock('@/components/sidebar/host-admission/ssh/AddRemoteHostDialog', () => ({
  AddRemoteHostDialog: () => null
}))
vi.mock('./use-bot-offer-host-choice', () => ({
  useBotOfferHostChoice: () => ({
    hostChoice: {
      host: { hostId: 'local', blocked: false, label: 'This computer' },
      busy: false,
      reset: vi.fn()
    },
    create: vi.fn(),
    here: true,
    omitted: [],
    worktrees: [],
    reveal: () => undefined
  })
}))
vi.mock('./use-bot-agent-choices', () => ({
  useNewBotAgentMenu: () => ({
    model: {},
    choices: [{ id: 'pelago-direct', label: 'Pelago Direct' }]
  })
}))
vi.mock('./use-bot-agent-setup', () => ({
  useBotAgentSetup: () => ({
    setup: { agent: 'pelago-direct' },
    setSetup: vi.fn(),
    intent: 'ask',
    chatDefault: 'ask',
    dirty: false,
    reset: vi.fn()
  })
}))
vi.mock('./use-new-bot-picture', () => ({
  useNewBotHostLooks: () => [],
  useNewBotPicture: () => ({
    avatar: 'bot',
    avatarColor: '#3b82f6',
    avatarOutfit: undefined,
    color: '#3b82f6',
    shownUpload: null,
    dirty: false,
    reset: vi.fn(),
    saveUpload: vi.fn()
  })
}))
vi.mock('./use-new-bot-generate-face', () => ({
  followedByPicture: () => (p: unknown) => p,
  useNewBotDialogPicture: () => ({
    intake: { reading: false, dismiss: vi.fn() },
    face: { reset: vi.fn() }
  })
}))
vi.mock('./BotRunsOnPicker', () => ({ BotRunsOnPicker: () => null }))
vi.mock('./NewBotPictureButton', () => ({
  NewBotPictureButton: ({ children }: { children: React.ReactNode }) => <div>{children}</div>
}))
vi.mock('./NewBotPurposeField', () => ({ NewBotPurposeField: () => null }))
vi.mock('./NewBotProposalFields', () => ({
  NewBotProposalFields: () => null,
  NewBotTakesOver: () => null
}))
vi.mock('./NewBotTemplateParts', () => ({ NewBotTemplateParts: () => null }))
vi.mock('./BotImportNudge', () => ({ BotImportNudge: () => null }))
vi.mock('./sharing/NewBotFromShareParts', () => ({ useShareOrigin: () => undefined }))
vi.mock('./NewBotDialogFooter', () => ({
  NewBotDialogFooter: ({ onTemplate }: { onTemplate?: () => void }) =>
    onTemplate ? (
      <button type="button" onClick={onTemplate}>
        Browse templates
      </button>
    ) : null
}))

import { NewBotDialog } from './NewBotDialog'

beforeEach(() => {
  mocks.openBotTemplates.mockReset()
})

afterEach(() => {
  cleanup()
})

describe('NewBotDialog targetDepartment preservation', () => {
  it('preserves targetDepartment (deptId, name, hostId) when clicking Browse templates', () => {
    const onOpenChange = vi.fn()
    render(
      <NewBotDialog
        open
        onOpenChange={onOpenChange}
        targetDepartment={
          {
            deptId: 'dept-growth',
            name: 'Growth Team',
            hostId: 'local'
          } as unknown as { deptId: string; hostId: 'local' }
        }
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Browse templates' }))
    expect(onOpenChange).toHaveBeenCalledWith(false, undefined)
    expect(mocks.openBotTemplates).toHaveBeenCalledWith(undefined, {
      departmentId: 'dept-growth',
      departmentName: 'Growth Team',
      hostId: 'local'
    })
  })
})
