// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import {
  buildLocalSkillMarkdown,
  CreateLocalSkillDialog,
  deriveLocalSkillSlug,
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

  it('opens the shared skills folder via shell IPC from ZtcSharedDefaultsTab, saves directly to shared pool without OS picker, and refreshes Shared Brain (C-08)', async () => {
    expect(await openLocalSkillsFolder('/home/user/.orca/bots/_shared/skills')).toBe(true)
    expect(mocks.openInFileManager).toHaveBeenCalledWith(
      '/home/user/.orca/bots/_shared/skills',
      LOCAL_EXECUTION_HOST_ID
    )

    // The tab also draws the web-search settings, which load on their own once it is open.
    const runtimeCall = vi.fn(async ({ method }: { method: string }) => ({
      ok: true,
      result:
        method === 'pelago.webSearch.getConfig'
          ? { provider: 'auto', searxngBaseUrl: null, providers: {}, protection: null }
          : { filesApplied: 1 }
    }))
    window.api = {
      ...window.api,
      runtime: { call: runtimeCall }
    } as unknown as typeof window.api

    mocks.openInFileManager.mockClear()
    const onSkillsChanged = vi.fn()
    render(
      <ZtcSharedDefaultsTab
        folder="/home/user/.orca/bots/_shared"
        defaults={{}}
        sharedSkills={[]}
        onUpdated={vi.fn()}
        onSkillsChanged={onSkillsChanged}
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
    fireEvent.click(screen.getByRole('button', { name: 'Create SKILL.md' }))

    await waitFor(() => {
      expect(runtimeCall).toHaveBeenCalledWith(
        expect.objectContaining({
          method: 'bots.shared.skills.import',
          params: expect.objectContaining({
            mode: 'replace',
            files: [
              expect.objectContaining({
                skillName: 'release-guide',
                relativePath: 'SKILL.md'
              })
            ]
          })
        })
      )
    })
    expect(mocks.pickDirectory).not.toHaveBeenCalled()
    expect(onSkillsChanged).toHaveBeenCalledTimes(1)
  })

  it('auto-generates a deterministic ASCII slug for pure Chinese skill names so 1-click creation works smoothly (D-06/D-07)', async () => {
    const derived = deriveLocalSkillSlug('财报核验规范', '')
    expect(derived.usedFallback).toBe(true)
    expect(derived.slug).toMatch(/^skill-[0-9a-f]{8}$/)
    expect(deriveLocalSkillSlug('...', '').slug).toBe('')

    const runtimeCall = vi.fn().mockResolvedValue({ ok: true, result: { filesApplied: 1 } })
    window.api = {
      ...window.api,
      runtime: { call: runtimeCall }
    } as unknown as typeof window.api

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

    fireEvent.change(screen.getByLabelText('Skill name'), { target: { value: '财报核验规范' } })
    const submitBtn = screen.getByRole('button', { name: 'Create SKILL.md' })
    expect((submitBtn as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(submitBtn)

    await waitFor(() => {
      expect(runtimeCall).toHaveBeenCalledWith(
        expect.objectContaining({
          method: 'bots.shared.skills.import',
          params: expect.objectContaining({
            files: [
              expect.objectContaining({
                skillName: derived.slug,
                relativePath: 'SKILL.md',
                content: expect.stringContaining('name: "财报核验规范"')
              })
            ]
          })
        })
      )
    })
    expect(mocks.pickDirectory).not.toHaveBeenCalled()
    expect(onCreated).toHaveBeenCalledWith(
      `/home/user/.orca/bots/_shared/skills/${derived.slug}/SKILL.md`
    )
  })

  it('creates slug subfolder via pickDirectory + fs.createDir + fs.writeFile when explicitly choosing Custom Folder', async () => {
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

    fireEvent.click(screen.getByRole('button', { name: 'Custom Folder…' }))
    fireEvent.change(screen.getByLabelText('Skill name'), { target: { value: 'Deploy Check' } })
    fireEvent.click(screen.getByRole('button', { name: 'Choose Folder & Create' }))

    await waitFor(() => {
      expect(mocks.pickDirectory).toHaveBeenCalledTimes(1)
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
