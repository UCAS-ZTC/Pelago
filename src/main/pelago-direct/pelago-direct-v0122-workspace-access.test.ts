// V22-01 security & functional tests: read-only registered workspaces for Pelago Direct bots & repo list.
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import type { PelagoVerifiedArtifact } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { collectRegisteredNonBotWorkspaces } from '../bots/pelago-registered-workspaces'
import { PathSandboxError, resolveSandboxedReadPath } from './pelago-direct-path-sandbox'
import { prepareDirectSessionLaunchContext } from './pelago-direct-session-turn-helpers'
import { refreshDirectStandingInstructions } from './pelago-direct-standing-instructions'
import { executeDirectSandboxedTool } from './pelago-direct-tool-runner'

const tempDirs: string[] = []

async function makeTempDir(prefix = 'pd-v22-01-'): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeBot(overrides: Partial<Bot> & { id: string; name: string; folder: string; folderWorkspaceId: string }): Bot {
  return {
    hostId: LOCAL_EXECUTION_HOST_ID,
    agent: 'pelago-direct',
    avatar: null,
    chatSessionId: `chat-${overrides.id}`,
    paused: false,
    members: [],
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    slack: null,
    linear: null,
    github: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true }).catch(() => undefined)
  }
})

describe('[V22-01] Registered non-bot workspace collector zero-trust filtering', () => {
  it('collects owner-registered local workspaces while excluding bot homes, group homes, botsRoot, enclosing ancestors, symlinks & remote rows', async () => {
    const root = await makeTempDir()
    const botsRoot = join(root, 'bots')
    const bot1Home = join(botsRoot, 'bot-1')
    const bot2Home = join(botsRoot, 'bot-2')
    const externalBotHome = join(root, 'detached-bot-home')
    const groupHome = join(botsRoot, '_group-1')
    const userProject = join(root, 'project-workspace-1')
    const gitWt = join(root, 'git-wt-1')
    const remoteDir = join(root, 'remote-placeholder')
    const archivedDir = join(root, 'archived-ws')
    const symlinkToBot = join(root, 'sym-to-bot')

    await Promise.all([
      mkdir(bot1Home, { recursive: true }),
      mkdir(bot2Home, { recursive: true }),
      mkdir(externalBotHome, { recursive: true }),
      mkdir(groupHome, { recursive: true }),
      mkdir(userProject, { recursive: true }),
      mkdir(gitWt, { recursive: true }),
      mkdir(remoteDir, { recursive: true }),
      mkdir(archivedDir, { recursive: true })
    ])

    let madeLink = false
    try {
      await symlink(bot2Home, symlinkToBot, process.platform === 'win32' ? 'junction' : 'dir')
      madeLink = true
    } catch {
      madeLink = false
    }

    const bots = [
      makeBot({ id: 'bot-1', name: 'Engineer', folder: 'bot-1', folderWorkspaceId: 'fw-bot-1' }),
      makeBot({ id: 'bot-2', name: 'OtherBot', folder: 'bot-2', folderWorkspaceId: 'fw-bot-2' }),
      makeBot({ id: 'bot-3', name: 'Detached', folder: 'bot-3', folderWorkspaceId: 'fw-detached' })
    ]

    const workspaces = await collectRegisteredNonBotWorkspaces({
      botsRoot,
      bots,
      botGroupHomeFolderIds: ['fw-group-1'],
      projectGroups: [
        { id: 'pg-bots', parentPath: botsRoot, connectionId: null },
        { id: 'pg-user', parentPath: root, connectionId: null }
      ],
      folderWorkspaces: [
        { id: 'fw-proj-1', name: '项目工作区 1', folderPath: userProject, projectGroupId: 'pg-user', isArchived: false },
        { id: 'fw-bot-1', name: 'Engineer', folderPath: bot1Home, projectGroupId: 'pg-bots', isArchived: false },
        { id: 'fw-bot-2', name: 'OtherBot', folderPath: bot2Home, projectGroupId: 'pg-bots', isArchived: false },
        { id: 'fw-detached', name: 'Detached', folderPath: externalBotHome, projectGroupId: 'pg-user', isArchived: false },
        { id: 'fw-group-1', name: 'Group', folderPath: groupHome, projectGroupId: 'pg-bots', isArchived: false },
        { id: 'fw-parent-attack', name: 'ParentEscape', folderPath: root, projectGroupId: 'pg-user', isArchived: false },
        { id: 'fw-remote', name: 'SSH', folderPath: remoteDir, projectGroupId: 'pg-user', connectionId: 'ssh-1', isArchived: false },
        { id: 'fw-archived', name: 'Old', folderPath: archivedDir, projectGroupId: 'pg-user', isArchived: true },
        ...(madeLink
          ? [{ id: 'fw-sym', name: 'SymAttack', folderPath: symlinkToBot, projectGroupId: 'pg-user', isArchived: false }]
          : [])
      ],
      worktrees: [
        { id: 'wt-1', path: gitWt, displayName: 'feature/pricing', hostId: LOCAL_EXECUTION_HOST_ID },
        { id: 'wt-bot-sneak', path: bot2Home, displayName: 'sneak', hostId: LOCAL_EXECUTION_HOST_ID }
      ]
    })

    const realProj = await realpath(userProject)
    const realWt = await realpath(gitWt)
    expect(workspaces.map((w) => ({ id: w.worktreeId, root: w.rootPath }))).toEqual([
      { id: 'folder:fw-proj-1', root: realProj },
      { id: 'wt-1', root: realWt }
    ])
  })
})

describe('[V22-01] Pelago Direct read-only workspace tools, extract_grounded & strict write/secret/bot isolation', () => {
  it('allows read_file, list_files, grep & extract_grounded on registered Folder Workspace while blocking writes, secrets, symlinks & other bot homes', async () => {
    const root = await makeTempDir()
    const botsRoot = join(root, 'bots')
    const botHome = join(botsRoot, 'bot-2')
    const otherBotHome = join(botsRoot, 'bot-other')
    const projectWs = join(root, 'project-demo')
    const outsideSecretDir = join(root, 'outside-secret')

    await Promise.all([
      mkdir(botHome, { recursive: true }),
      mkdir(otherBotHome, { recursive: true }),
      mkdir(join(projectWs, 'src'), { recursive: true }),
      mkdir(join(projectWs, 'docs'), { recursive: true }),
      mkdir(join(projectWs, '.ssh'), { recursive: true }),
      mkdir(join(projectWs, '.aws'), { recursive: true }),
      mkdir(outsideSecretDir, { recursive: true })
    ])

    const pricingTs = join(projectWs, 'src', 'pricing.ts')
    const specMd = join(projectWs, 'docs', 'product-spec.md')
    const dotEnv = join(projectWs, '.env')
    const dotEnvLocal = join(projectWs, '.env.local')
    const sshKey = join(projectWs, '.ssh', 'id_rsa')
    const awsCreds = join(projectWs, '.aws', 'credentials')
    const vaultEnc = join(projectWs, 'pelago-model-fabric-keys.enc')
    const pemFile = join(projectWs, 'tls.pem')
    const otherBotMem = join(otherBotHome, 'MEMORY.md')
    const outsideTxt = join(outsideSecretDir, 'host-secret.txt')

    await Promise.all([
      writeFile(pricingTs, 'export const PRO_PRICE_USD = 49\nexport const ENTERPRISE_TIER = "custom"\n', 'utf8'),
      writeFile(specMd, '# Product Spec\nPro plan costs $49/month with SLA 99.9%.\n', 'utf8'),
      writeFile(dotEnv, 'STRIPE_SECRET_TOKEN=leaked_env_marker\n', 'utf8'),
      writeFile(dotEnvLocal, 'LOCAL_TOKEN=leaked_env_marker\n', 'utf8'),
      writeFile(sshKey, 'PRIVATE_KEY_leaked_env_marker\n', 'utf8'),
      writeFile(awsCreds, 'AWS_SECRET=leaked_env_marker\n', 'utf8'),
      writeFile(vaultEnc, 'ENC_VAULT_leaked_env_marker\n', 'utf8'),
      writeFile(pemFile, 'PEM_leaked_env_marker\n', 'utf8'),
      writeFile(otherBotMem, 'OTHER_BOT_PRIVATE_FACT\n', 'utf8'),
      writeFile(outsideTxt, 'OUTSIDE_HOST_SECRET\n', 'utf8')
    ])

    const symEscapeFile = join(projectWs, 'docs', 'escape-link.txt')
    const symEscapeDir = join(projectWs, 'escape-dir')
    let fileLinkMade = false
    let dirLinkMade = false
    try {
      await symlink(outsideTxt, symEscapeFile)
      fileLinkMade = true
    } catch {
      fileLinkMade = false
    }
    try {
      await symlink(outsideSecretDir, symEscapeDir, process.platform === 'win32' ? 'junction' : 'dir')
      dirLinkMade = true
    } catch {
      dirLinkMade = false
    }

    const workspaces = await collectRegisteredNonBotWorkspaces({
      botsRoot,
      bots: [
        makeBot({ id: 'bot-2', name: '产品研发工程师', folder: 'bot-2', folderWorkspaceId: 'fw-bot-2' }),
        makeBot({ id: 'bot-other', name: '财务总监', folder: 'bot-other', folderWorkspaceId: 'fw-bot-other' })
      ],
      folderWorkspaces: [
        { id: 'fw-proj-1', name: '项目工作区 1', folderPath: projectWs, projectGroupId: 'pg-user', isArchived: false },
        { id: 'fw-bot-other', name: '财务总监', folderPath: otherBotHome, projectGroupId: 'pg-bots', isArchived: false }
      ]
    })

    const savedArtifacts: PelagoVerifiedArtifact[] = []
    const ctx = {
      sessionId: 'sess-bot-2',
      botId: 'bot-2',
      worktreeId: 'folder:fw-bot-2',
      launchDirectory: botHome,
      readonlyAllowedDirs: workspaces.map((w) => w.rootPath),
      readonlyAllowedWorkspaces: workspaces,
      saveVerifiedArtifact: async (art: PelagoVerifiedArtifact) => {
        savedArtifacts.push(art)
        return art
      }
    }

    // 1. read_file succeeds on registered Folder Workspace files.
    const readTs = await executeDirectSandboxedTool('read_file', { path: pricingTs }, ctx)
    expect(readTs.isError).toBe(false)
    expect(readTs.text).toContain('PRO_PRICE_USD = 49')

    // 2. list_files succeeds on registered Folder Workspace & hides all sensitive files.
    const listed = await executeDirectSandboxedTool('list_files', { path: projectWs }, ctx)
    expect(listed.isError).toBe(false)
    expect(listed.text).toContain('src/pricing.ts')
    expect(listed.text).toContain('docs/product-spec.md')
    expect(listed.text).not.toContain('.env')
    expect(listed.text).not.toContain('id_rsa')
    expect(listed.text).not.toContain('credentials')
    expect(listed.text).not.toContain('tls.pem')
    expect(listed.text).not.toContain('pelago-model-fabric-keys.enc')

    // 3. grep succeeds on code/docs inside registered Folder Workspace & NEVER leaks sensitive files (even with glob).
    const grepOk = await executeDirectSandboxedTool('grep', { pattern: 'PRO_PRICE_USD', path: projectWs }, ctx)
    expect(grepOk.isError).toBe(false)
    expect(grepOk.text).toContain('src/pricing.ts:1:')

    const grepSecrets = await executeDirectSandboxedTool('grep', { pattern: 'leaked_env_marker', path: projectWs }, ctx)
    expect(grepSecrets.isError).toBe(false)
    expect(grepSecrets.text).toBe('No matches found for "leaked_env_marker".')
    expect(grepSecrets.text).not.toContain('STRIPE_SECRET_TOKEN')

    const grepEnvGlob = await executeDirectSandboxedTool(
      'grep',
      { pattern: 'leaked_env_marker', path: projectWs, glob: '.env*' },
      ctx
    )
    expect(grepEnvGlob.isError).toBe(false)
    expect(grepEnvGlob.text).toBe('No matches found for "leaked_env_marker".')
    expect(grepEnvGlob.text).not.toContain('STRIPE_SECRET_TOKEN')

    // 4. Sensitive files & sensitive subdirectories are rejected on read_file / list_files / grep.
    for (const sensitive of [dotEnv, dotEnvLocal, sshKey, awsCreds, vaultEnc, pemFile]) {
      await expect(
        resolveSandboxedReadPath(botHome, sensitive, { readonlyAllowedDirs: ctx.readonlyAllowedDirs })
      ).rejects.toThrow(PathSandboxError)
    }
    const listSsh = await executeDirectSandboxedTool('list_files', { path: join(projectWs, '.ssh') }, ctx)
    expect(listSsh.isError).toBe(true)

    // 5. Symlink escapes inside registered Folder Workspace are rejected.
    if (fileLinkMade) {
      await expect(
        resolveSandboxedReadPath(botHome, symEscapeFile, { readonlyAllowedDirs: ctx.readonlyAllowedDirs })
      ).rejects.toThrow(PathSandboxError)
    }
    if (dirLinkMade) {
      const listSymDir = await executeDirectSandboxedTool('list_files', { path: symEscapeDir }, ctx)
      expect(listSymDir.isError).toBe(true)
    }

    // 6. Another bot's home folder remains strictly BLOCKED.
    const readOtherBot = await executeDirectSandboxedTool('read_file', { path: otherBotMem }, ctx)
    expect(readOtherBot.isError).toBe(true)
    const listOtherBot = await executeDirectSandboxedTool('list_files', { path: otherBotHome }, ctx)
    expect(listOtherBot.isError).toBe(true)

    // 7. Mutations (write_file / edit_file / delete_file) and run_shell cwd remain strictly confined to botHome!
    const writeProj = await executeDirectSandboxedTool(
      'write_file',
      { path: join(projectWs, 'src', 'pwn.ts'), content: 'bad' },
      ctx
    )
    expect(writeProj.isError).toBe(true)
    const editProj = await executeDirectSandboxedTool(
      'edit_file',
      { path: pricingTs, old_text: '49', new_text: '0' },
      ctx
    )
    expect(editProj.isError).toBe(true)
    const delProj = await executeDirectSandboxedTool('delete_file', { path: pricingTs }, ctx)
    expect(delProj.isError).toBe(true)
    const shellProj = await executeDirectSandboxedTool(
      'run_shell',
      { command: 'echo hi', cwd: projectWs },
      ctx
    )
    expect(shellProj.isError).toBe(true)

    // 8. extract_grounded succeeds on registered Folder Workspace & infers `folder:fw-proj-1` for Locate in Editor!
    const extracted = await executeDirectSandboxedTool(
      'extract_grounded',
      {
        file_path: specMd,
        title: 'Pricing Spec Audit',
        claims: [{ extractionClass: 'metric', extractionText: 'Pro plan costs $49/month with SLA 99.9%.' }]
      },
      ctx
    )
    expect(extracted.isError).toBe(false)
    expect(savedArtifacts).toHaveLength(1)
    expect(savedArtifacts[0]?.worktreeId).toBe('folder:fw-proj-1')
    expect(savedArtifacts[0]?.sources[0]?.worktreeId).toBe('folder:fw-proj-1')
    expect(savedArtifacts[0]?.sources[0]?.workspacePath).toBe('docs/product-spec.md')
    expect(savedArtifacts[0]?.verification.verdict).toBe('verified')

    // 9. extract_grounded still blocks sensitive files & other bot homes.
    const extractEnv = await executeDirectSandboxedTool(
      'extract_grounded',
      { file_path: dotEnv, claims: [{ extractionClass: 'secret', extractionText: 'leaked_env_marker' }] },
      ctx
    )
    expect(extractEnv.isError).toBe(true)
    const extractOther = await executeDirectSandboxedTool(
      'extract_grounded',
      { file_path: otherBotMem, claims: [{ extractionClass: 'secret', extractionText: 'OTHER_BOT' }] },
      ctx
    )
    expect(extractOther.isError).toBe(true)
  })

  it('injects registered workspaces into owner bot sessions & standing instructions while isolating non-owner turns', async () => {
    const root = await makeTempDir()
    const botsRoot = join(root, 'bots')
    const botHome = join(botsRoot, 'bot-1')
    const projectWs = join(root, 'proj-1')
    await Promise.all([mkdir(botHome, { recursive: true }), mkdir(projectWs, { recursive: true })])
    await writeFile(join(botHome, 'SOUL.md'), '# Product Dev\n', 'utf8')

    const bot = makeBot({ id: 'bot-1', name: '产品研发工程师', folder: 'bot-1', folderWorkspaceId: 'fw-bot-1' })
    const record = {
      sessionId: 'sess-ws-inject',
      provider: 'pelago-direct',
      location: { workspaceId: 'folder:fw-bot-1', hostId: LOCAL_EXECUTION_HOST_ID },
      title: 'Delegation',
      createdAt: 1,
      updatedAt: 1
    } as unknown as AgentSessionRecord
    const realProj = await realpath(projectWs)
    const listRegisteredWorkspaces = async () => [
      { worktreeId: 'folder:fw-proj-1', kind: 'folder' as const, name: '项目工作区 1', rootPath: realProj }
    ]
    const sources = {
      store: {} as never,
      resolveWorkspacePath: async () => botHome,
      resolveBaseEnvironment: async () => ({}),
      resolveAgentEnvironment: async () => ({})
    }

    const ownerLaunch = await prepareDirectSessionLaunchContext({
      sessionId: record.sessionId,
      record,
      launchDirectory: botHome,
      spawnToken: 'tok',
      initialBot: bot,
      actsForOwner: true,
      sources,
      listRegisteredWorkspaces,
      botsRoot
    })
    expect(ownerLaunch.readonlyAllowedDirs).toContain(realProj)
    expect(ownerLaunch.readonlyAllowedWorkspaces).toHaveLength(1)

    const nonOwnerLaunch = await prepareDirectSessionLaunchContext({
      sessionId: record.sessionId,
      record,
      launchDirectory: botHome,
      spawnToken: 'tok',
      initialBot: bot,
      actsForOwner: false,
      sources,
      listRegisteredWorkspaces,
      botsRoot
    })
    expect(nonOwnerLaunch.readonlyAllowedDirs).not.toContain(realProj)
    expect(nonOwnerLaunch.readonlyAllowedWorkspaces).toEqual([])

    const refreshedOwner = await refreshDirectStandingInstructions({
      sessionId: record.sessionId,
      record,
      launchDirectory: botHome,
      readOnlyMode: null,
      liveBot: bot,
      actsForOwner: true,
      fallbackStandingInstructions: null,
      sources,
      listBots: () => [bot],
      listRegisteredWorkspaces,
      botsRoot
    })
    expect(refreshedOwner.readonlyAllowedDirs).toContain(realProj)
    expect(refreshedOwner.standingInstructions).toContain('Registered Project & Folder Workspaces')
    expect(refreshedOwner.standingInstructions).toContain('项目工作区 1')
    expect(refreshedOwner.standingInstructions).toContain(realProj)

    const refreshedExternal = await refreshDirectStandingInstructions({
      sessionId: record.sessionId,
      record,
      launchDirectory: botHome,
      readOnlyMode: null,
      liveBot: bot,
      actsForOwner: false,
      fallbackStandingInstructions: null,
      sources,
      listBots: () => [bot],
      listRegisteredWorkspaces,
      botsRoot
    })
    expect(refreshedExternal.readonlyAllowedDirs).not.toContain(realProj)
    expect(refreshedExternal.standingInstructions ?? '').not.toContain(realProj)

    // A manager may look into the homes of the employees below them, for as long as they are below them.
    const colleague = async (id: string, org: Bot['org']): Promise<Bot> => {
      await mkdir(join(botsRoot, id), { recursive: true })
      return { ...bot, id, name: id, folder: id, org }
    }
    const lead: Bot = { ...bot, org: { role: 'lead' } }
    const member = await colleague('bot-member', { role: 'member', managerBotId: lead.id })
    const peer = await colleague('bot-peer', { role: 'member' })
    const homesFor = async (liveBot: Bot, others: Bot[], actsForOwner = true) => {
      const { readonlyAllowedDirs, subordinateHomes, standingInstructions } =
        await refreshDirectStandingInstructions({
          sessionId: record.sessionId,
          record,
          launchDirectory: botHome,
          readOnlyMode: null,
          liveBot,
          actsForOwner,
          fallbackStandingInstructions: null,
          sources,
          listBots: () => [liveBot, ...others],
          botsRoot
        })
      const homes = (subordinateHomes ?? []).map((folder) => basename(folder))
      expect(subordinateHomes?.every((folder) => readonlyAllowedDirs?.includes(folder)) ?? true).toBe(true)
      expect(Boolean(standingInstructions?.includes('Work Folders of the Employees Below You'))).toBe(
        homes.length > 0
      )
      return homes
    }
    expect(await homesFor(lead, [member, peer])).toEqual(['bot-member'])
    expect(await homesFor(lead, [{ ...member, org: { role: 'member' } }, peer])).toEqual([])
    expect(await homesFor({ ...lead, org: { role: 'member' } }, [member, peer])).toEqual([])
    expect(await homesFor(lead, [member, peer], false)).toEqual([])
  })
})
