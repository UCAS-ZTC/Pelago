// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import {
  buildLocalSkillMarkdown,
  CreateLocalSkillDialog,
  openLocalSkillsFolder,
  toLocalSkillSlug
} from './CreateLocalSkillDialog'
import { ZtcSharedDefaultsTab } from '@/components/settings/bots/ztc-shared/ZtcSharedDefaultsTab'

const mocks = vi.hoisted(() => ({
  createDir: vi.fn(),
  writeFile: vi.fn(),
  openInFileManager: vi.fn(),
  pickDirectory: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
    info: vi.fn(),
    warning: vi.fn()
  }
}))

const initialStoreState = useAppStore.getState()

describe('Local skill workflow & Shared Skills folder open (Item 4)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAppStore.setState(initialStoreState, true)
    mocks.createDir.mockResolvedValue(undefined)
    mocks.writeFile.mockResolvedValue({ ok: true })
    mocks.openInFileManager.mockResolvedValue({ ok: true })
    mocks.pickDirectory.mockResolvedValue('/home/user/.orca/bots/_shared/skills/release-guide')

    window.api = {
      ...window.api,
      fs: {
        ...window.api?.fs,
        createDir: mocks.createDir,
        writeFile: mocks.writeFile
      },
      shell: {
        ...window.api?.shell,
        openInFileManager: mocks.openInFileManager,
        pickDirectory: mocks.pickDirectory
      }
    } as unknown as typeof window.api
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState(initialStoreState, true)
  })

  it('sanitizes slugs and generates valid SKILL.md frontmatter', () => {
    expect(toLocalSkillSlug('  Release / Check-List!  ')).toBe('release-check-list')
    expect(toLocalSkillSlug('...')).toBe('')

    const md = buildLocalSkillMarkdown({
      slug: 'release-check',
      name: 'Release Check',
      description: 'Verify release steps',
      instructions: 'Run tests first.'
    })
    expect(md).toContain('name: "Release Check"')
    expect(md).toContain('description: "Verify release steps"')
    expect(md).toContain('Run tests first.')
  })

  it('creates a project local skill under .agents/skills/<slug>/SKILL.md via safe IPC', async () => {
    useAppStore.setState({
      repos: [
        {
          id: 'repo-1',
          path: '/work/pelago',
          displayName: 'pelago',
          badgeColor: '#000',
          addedAt: 0,
          executionHostId: LOCAL_EXECUTION_HOST_ID
        }
      ]
    })
    const onCreated = vi.fn()
    const onOpenChange = vi.fn()

    render(
      <CreateLocalSkillDialog
        open
        onOpenChange={onOpenChange}
        sharedSkillsDir="/home/user/.orca/bots/_shared/skills"
        defaultScope="project"
        onCreated={onCreated}
      />
    )

    fireEvent.change(screen.getByLabelText('Skill name'), { target: { value: 'Release Checklist' } })
    fireEvent.change(screen.getByLabelText('Short description'), {
      target: { value: 'Run pre-release checks' }
    })
    fireEvent.change(screen.getByLabelText('Instructions (SKILL.md)'), {
      target: { value: '1. Run vitest\n2. Check changelog' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Create SKILL.md' }))

    await waitFor(() => {
      expect(mocks.writeFile).toHaveBeenCalledTimes(1)
    })
    expect(mocks.createDir).toHaveBeenCalledWith({
      dirPath: '/work/pelago/.agents/skills/release-checklist'
    })
    expect(mocks.writeFile).toHaveBeenCalledWith(
      expect.objectContaining({
        filePath: '/work/pelago/.agents/skills/release-checklist/SKILL.md',
        content: expect.stringContaining('name: "Release Checklist"')
      })
    )
    expect(onCreated).toHaveBeenCalledWith('/work/pelago/.agents/skills/release-checklist/SKILL.md')
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('opens the shared skills folder via shell IPC from ZtcSharedDefaultsTab and supports shared folder creation', async () => {
    expect(await openLocalSkillsFolder('/home/user/.orca/bots/_shared/skills')).toBe(true)
    expect(mocks.openInFileManager).toHaveBeenCalledWith(
      '/home/user/.orca/bots/_shared/skills',
      LOCAL_EXECUTION_HOST_ID
    )

    mocks.openInFileManager.mockClear()
    render(
      <ZtcSharedDefaultsTab
        folder="/home/user/.orca/bots/_shared"
        defaults={{}}
        sharedSkills={[]}
        onUpdated={vi.fn()}
      />
    )

    const folderBtn = document.querySelector('[data-ztc-shared-skills-open-folder]')
    expect(folderBtn).not.toBeNull()
    fireEvent.click(folderBtn as Element)
    expect(mocks.openInFileManager).toHaveBeenCalledWith(
      '/home/user/.orca/bots/_shared/skills',
      LOCAL_EXECUTION_HOST_ID
    )

    const createBtn = document.querySelector('[data-ztc-shared-skills-create]')
    expect(createBtn).not.toBeNull()
    fireEvent.click(createBtn as Element)
    expect(document.querySelector('[data-pelago-create-local-skill-dialog]')).not.toBeNull()

    fireEvent.change(screen.getByLabelText('Skill name'), { target: { value: 'Release Guide' } })
    fireEvent.click(screen.getByRole('button', { name: 'Choose Folder & Create' }))

    await waitFor(() => {
      expect(mocks.writeFile).toHaveBeenCalledWith(
        expect.objectContaining({
          filePath: '/home/user/.orca/bots/_shared/skills/release-guide/SKILL.md',
          access: { kind: 'user-file' }
        })
      )
    })
  })

  it('preserves effectiveSlug subfolder when user picks the shared skills pool root directly (P1-38a)', async () => {
    mocks.pickDirectory.mockResolvedValue('/home/user/.orca/bots/_shared/skills')
    const runtimeCall = vi.fn().mockResolvedValue({ ok: true, result: { filesApplied: 1 } })
    window.api = {
      ...window.api,
      runtime: { call: runtimeCall }
    } as unknown as typeof window.api

    const onCreated = vi.fn()
    const { rerender } = render(
      <CreateLocalSkillDialog
        open
        onOpenChange={vi.fn()}
        sharedSkillsDir="/home/user/.orca/bots/_shared/skills"
        defaultScope="shared"
        onCreated={onCreated}
      />
    )

    fireEvent.change(screen.getByLabelText('Skill name'), { target: { value: 'Daily Brief' } })
    fireEvent.click(screen.getByRole('button', { name: 'Choose Folder & Create' }))

    await waitFor(() => {
      expect(runtimeCall).toHaveBeenCalledWith(
        expect.objectContaining({
          method: 'bots.shared.skills.import',
          params: expect.objectContaining({
            mode: 'replace',
            files: [
              expect.objectContaining({
                skillName: 'daily-brief',
                relativePath: 'SKILL.md'
              })
            ]
          })
        })
      )
    })
    expect(onCreated).toHaveBeenCalledWith('/home/user/.orca/bots/_shared/skills/daily-brief/SKILL.md')

    // Second creation in the same shared root writes to its own distinct slug folder without overwriting.
    rerender(
      <CreateLocalSkillDialog
        open
        onOpenChange={vi.fn()}
        sharedSkillsDir="/home/user/.orca/bots/_shared/skills"
        defaultScope="shared"
        onCreated={onCreated}
      />
    )
    fireEvent.change(screen.getByLabelText('Skill name'), { target: { value: 'Ops Audit' } })
    fireEvent.click(screen.getByRole('button', { name: 'Choose Folder & Create' }))

    await waitFor(() => {
      expect(onCreated).toHaveBeenCalledWith('/home/user/.orca/bots/_shared/skills/ops-audit/SKILL.md')
    })
  })

  it('creates slug subfolder via fs.createDir + fs.writeFile when picking a custom parent folder without runtime RPC', async () => {
    mocks.pickDirectory.mockResolvedValue('/work/custom-skills')
    const onCreated = vi.fn()

    render(
      <CreateLocalSkillDialog
        open
        onOpenChange={vi.fn()}
        sharedSkillsDir="/home/user/.orca/bots/_shared/skills"
        defaultScope="shared"
        onCreated={onCreated}
      />
    )

    fireEvent.change(screen.getByLabelText('Skill name'), { target: { value: 'Deploy Check' } })
    fireEvent.click(screen.getByRole('button', { name: 'Choose Folder & Create' }))

    await waitFor(() => {
      expect(mocks.createDir).toHaveBeenCalledWith({ dirPath: '/work/custom-skills/deploy-check' })
      expect(mocks.writeFile).toHaveBeenCalledWith(
        expect.objectContaining({
          filePath: '/work/custom-skills/deploy-check/SKILL.md',
          access: { kind: 'user-file' }
        })
      )
    })
    expect(onCreated).toHaveBeenCalledWith('/work/custom-skills/deploy-check/SKILL.md')
  })
})
