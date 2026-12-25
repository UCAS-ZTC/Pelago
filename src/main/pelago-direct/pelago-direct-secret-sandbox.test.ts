import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { classifyCompactToolCategory } from './pelago-direct-compact-tool-catalog'
import { execDirectExtractGrounded } from './pelago-direct-extract-tool'
import { classifyExecutionGovernanceGate } from './pelago-direct-governance-policy'
import {
  isSensitiveWorkspaceSecretPath,
  resolveSandboxedReadPath,
  withApprovedSensitiveReadPath
} from './pelago-direct-path-sandbox'
import { lookAroundToolDecision } from '../bots/bot-look-around-policy'
import { execDirectReadFile } from './pelago-direct-read-doc'
import { execDirectGrep, execDirectListFiles } from './pelago-direct-search-tools'
import { classifyDirectToolPolicy } from './pelago-direct-tool-policy'
import { createDefaultDirectToolRegistry, defaultDirectToolRegistry } from './pelago-direct-tool-registry'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function seedSecretWorkspace(): string {
  const dir = makeTempDir('pelago-r1-03-ws-')
  mkdirSync(join(dir, 'src'), { recursive: true })
  mkdirSync(join(dir, 'tls'), { recursive: true })
  mkdirSync(join(dir, '.git'), { recursive: true })
  writeFileSync(join(dir, '.env'), 'API_SECRET=env_secret_111\n', 'utf8')
  writeFileSync(join(dir, '.env.local'), 'LOCAL_SECRET=local_secret_222\n', 'utf8')
  writeFileSync(join(dir, '.env.example'), 'API_SECRET=replace_me\n', 'utf8')
  writeFileSync(join(dir, '.npmrc'), '//registry.npmjs.org/:_authToken=npm_secret_333\n', 'utf8')
  writeFileSync(join(dir, '.git', 'config'), '[core]\n\trepositoryformatversion = 0\n', 'utf8')
  writeFileSync(join(dir, 'tls', 'private.key'), 'KEY_SECRET_444\n', 'utf8')
  writeFileSync(join(dir, 'src', 'app.ts'), 'export const hello = "API_SECRET_SAFE_CODE"\n', 'utf8')
  return dir
}

describe('[R1-03] Sensitive workspace secret file gating across sandbox, search, policy & governance', () => {
  it('classifies sensitive secret files accurately while allowing safe .env templates and source files', () => {
    for (const sensitive of [
      '.env',
      '.env.local',
      '.env.production',
      'apps/web/.env.staging',
      '.npmrc',
      '.git/config',
      'tls/private.key',
      'certs/server.pem',
      '.orca/bot-tools.json',
      'data/app.sqlite',
      'bot-tool-credentials.json'
    ]) {
      expect(isSensitiveWorkspaceSecretPath(sensitive), sensitive).toBe(true)
    }

    for (const safe of ['.env.example', '.env.sample', '.env.template', 'src/app.ts', 'README.md']) {
      expect(isSensitiveWorkspaceSecretPath(safe), safe).toBe(false)
    }
  })

  it('hard-refuses sensitive secret reads and silently hides them from list_files/grep when actsForOwner is false', async () => {
    const dir = seedSecretWorkspace()

    for (const secretPath of ['.env', '.env.local', '.npmrc', 'tls/private.key', '.git/config']) {
      await expect(
        resolveSandboxedReadPath(dir, secretPath, { actsForOwner: false })
      ).rejects.toThrow(/sensitive credential file|protected path|Access denied/i)

      await expect(
        execDirectReadFile(
          { path: secretPath },
          { launchDirectory: dir, sessionId: 'sess-r1-03', actsForOwner: false }
        )
      ).rejects.toThrow(/sensitive credential file|protected path|Access denied/i)
    }

    // extract_grounded also hard-refuses .env when actsForOwner === false
    await expect(
      execDirectExtractGrounded(
        { file_path: '.env', claims: [{ text: 'secret', quote: 'API_SECRET' }] },
        { launchDirectory: dir, sessionId: 'sess-r1-03', actsForOwner: false }
      )
    ).rejects.toThrow(/sensitive credential file|protected path|Access denied/i)

    // Ordinary source files and .env.example remain readable
    const appRes = await execDirectReadFile(
      { path: 'src/app.ts' },
      { launchDirectory: dir, sessionId: 'sess-r1-03', actsForOwner: false }
    )
    expect(appRes.isError).toBe(false)
    expect(appRes.text).toContain('API_SECRET_SAFE_CODE')

    const exampleRes = await execDirectReadFile(
      { path: '.env.example' },
      { launchDirectory: dir, sessionId: 'sess-r1-03', actsForOwner: false }
    )
    expect(exampleRes.isError).toBe(false)
    expect(exampleRes.text).toContain('replace_me')

    // list_files & grep silently omit sensitive files (no secret content, no existence hint)
    const listRes = await execDirectListFiles({}, { launchDirectory: dir, actsForOwner: false })
    expect(listRes.isError).toBe(false)
    expect(listRes.text).toContain('src/app.ts')
    expect(listRes.text).toContain('.env.example')
    expect(listRes.text).not.toMatch(/(?:^|\n)\.env(?:\.local)?(?:$|\n)/)
    expect(listRes.text).not.toContain('.npmrc')
    expect(listRes.text).not.toContain('private.key')
    expect(listRes.text).not.toContain('omitted for security')

    const grepRes = await execDirectGrep(
      { pattern: 'SECRET' },
      { launchDirectory: dir, actsForOwner: false }
    )
    expect(grepRes.isError).toBe(false)
    expect(grepRes.text).toContain('src/app.ts')
    expect(grepRes.text).toContain('.env.example')
    expect(grepRes.text).not.toContain('env_secret_111')
    expect(grepRes.text).not.toContain('local_secret_222')
    expect(grepRes.text).not.toContain('KEY_SECRET_444')
    expect(grepRes.text).not.toContain('skipped for security')
  })

  it('requires explicit approval / governance proposal for owner-acting secret reads while auto-allowing normal source files', async () => {
    const dir = seedSecretWorkspace()
    const basePolicyCtx = {
      permissionMode: 'ask' as const,
      interactionMode: 'default' as const,
      readOnlyMode: null,
      alwaysAllowed: new Set<string>(),
      actsForOwner: true
    }

    // Owner read_file / extract_grounded on .env -> ask (not silently allowed!)
    const readEnvPolicy = classifyDirectToolPolicy('read_file', { path: '.env' }, basePolicyCtx)
    expect(readEnvPolicy.decision).toBe('ask')
    if (readEnvPolicy.decision === 'ask') {
      expect(readEnvPolicy.approvalKey).toBe('read_secret:.env')
      // Once explicitly approved via alwaysAllowed, passes
      expect(
        classifyDirectToolPolicy('read_file', { path: '.env' }, {
          ...basePolicyCtx,
          alwaysAllowed: new Set([readEnvPolicy.approvalKey])
        }).decision
      ).toBe('allow')
    }

    const extractEnvPolicy = classifyDirectToolPolicy(
      'extract_grounded',
      { file_path: '.env.local' },
      basePolicyCtx
    )
    expect(extractEnvPolicy.decision).toBe('ask')

    // External trigger -> hard deny in policy and governance
    expect(
      classifyDirectToolPolicy('read_file', { path: '.env' }, {
        ...basePolicyCtx,
        actsForOwner: false
      }).decision
    ).toBe('deny')

    // Ordinary source & .env.example remain auto-allowed
    expect(classifyDirectToolPolicy('read_file', { path: 'src/app.ts' }, basePolicyCtx).decision).toBe('allow')
    expect(classifyDirectToolPolicy('read_file', { path: '.env.example' }, basePolicyCtx).decision).toBe('allow')

    // Company Governance Mode A (balanced) & Mode C (approval) emit proposal for .env; Mode B passes
    for (const governancePolicy of ['balanced', 'approval'] as const) {
      const gov = classifyExecutionGovernanceGate({
        toolName: 'read_file',
        args: { path: '.env' },
        governancePolicy,
        permissionMode: 'ask',
        isCompanyBot: true,
        isStructuredWorkerSession: false,
        actsForOwner: true,
        isAuthorizedSharedDeliverableWrite: false
      })
      expect(gov.mode).toBe('governance_proposal')
    }
    expect(
      classifyExecutionGovernanceGate({
        toolName: 'read_file',
        args: { path: '.env' },
        governancePolicy: 'autonomous',
        permissionMode: 'full-access',
        isCompanyBot: true,
        isStructuredWorkerSession: false,
        actsForOwner: true,
        isAuthorizedSharedDeliverableWrite: false
      }).mode
    ).toBe('pass')

    // Owner list_files / grep still hides sensitive secret content and emits only a non-sensitive count notice
    const ownerGrep = await execDirectGrep(
      { pattern: 'SECRET' },
      { launchDirectory: dir, actsForOwner: true }
    )
    expect(ownerGrep.text).not.toContain('env_secret_111')
    expect(ownerGrep.text).not.toContain('KEY_SECRET_444')
    expect(ownerGrep.text).toMatch(/skipped \d+ sensitive credential file/i)
  })

  it('[R2-02] canonicalizes .git/refs/../config & FETCH_HEAD, enforces realpath Gate-1 sandbox reads, and blocks secrets in look-around', async () => {
    const dir = seedSecretWorkspace()
    mkdirSync(join(dir, '.git', 'refs'), { recursive: true })
    mkdirSync(join(dir, '.git', 'hooks'), { recursive: true })
    writeFileSync(join(dir, '.git', 'FETCH_HEAD'), 'deadbeef\tbranch\thttps://user:tok@example.com/repo.git\n', 'utf8')
    writeFileSync(join(dir, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\n', 'utf8')

    for (const bypassPath of [
      '.git/refs/../config',
      './.git/refs/../config',
      '.git/FETCH_HEAD',
      '.git/hooks/pre-commit',
      '.git/modules/sub/config',
      'sub/SECRET.ENV',
      'sub/.env.',
      'data/state.db-wal',
      'ztc-local-webhook.json'
    ]) {
      expect(isSensitiveWorkspaceSecretPath(bypassPath), bypassPath).toBe(true)
    }

    // Even when actsForOwner is true, resolveSandboxedReadPath blocks unapproved sensitive reads
    await expect(
      resolveSandboxedReadPath(dir, '.git/refs/../config', { actsForOwner: true })
    ).rejects.toThrow(/sensitive credential file|requires explicit approval/i)
    await expect(
      resolveSandboxedReadPath(dir, '.git/FETCH_HEAD', { actsForOwner: true })
    ).rejects.toThrow(/sensitive credential file|requires explicit approval/i)

    // Approved Gate-1 scoped read succeeds ONLY for the explicitly approved canonical path
    const approved = await withApprovedSensitiveReadPath('.git/refs/../config', () =>
      resolveSandboxedReadPath(dir, '.git/refs/../config', { actsForOwner: true })
    )
    expect(approved.displayPath).toBe('.git/config')

    await expect(
      withApprovedSensitiveReadPath('.git/config', () =>
        resolveSandboxedReadPath(dir, '.env', { actsForOwner: true })
      )
    ).rejects.toThrow(/sensitive credential file|requires explicit approval/i)

    // Policy in look-around blocks sensitive reads and git show / git log -U1
    const lookAroundCtx = {
      permissionMode: 'ask' as const,
      interactionMode: 'default' as const,
      readOnlyMode: 'look-around' as const,
      alwaysAllowed: new Set<string>(),
      actsForOwner: true
    }
    expect(classifyDirectToolPolicy('read_file', { path: '.env' }, lookAroundCtx).decision).toBe('deny')
    expect(
      classifyDirectToolPolicy('read_file', { path: '.git/refs/../config' }, lookAroundCtx).decision
    ).toBe('deny')
    expect(
      classifyDirectToolPolicy('run_shell', { command: 'git show HEAD:.env' }, lookAroundCtx).decision
    ).toBe('deny')
    expect(
      classifyDirectToolPolicy('run_shell', { command: 'git show HEAD' }, lookAroundCtx).decision
    ).toBe('deny')
    expect(
      classifyDirectToolPolicy('run_shell', { command: 'git log -U1 -n 1' }, lookAroundCtx).decision
    ).toBe('deny')

    // bot-look-around-policy blocks Read/Grep on sensitive files & git show / git log -U1 / colon syntax
    expect(lookAroundToolDecision('Read', { file_path: '.env' }).decision).toBe('deny')
    expect(lookAroundToolDecision('Read', { file_path: '.git/refs/../config' }).decision).toBe('deny')
    expect(lookAroundToolDecision('Grep', { path: '.git/FETCH_HEAD', pattern: 'tok' }).decision).toBe('deny')
    expect(lookAroundToolDecision('Bash', { command: 'git show HEAD' }).decision).toBe('deny')
    expect(lookAroundToolDecision('Bash', { command: 'git diff HEAD:.env' }).decision).toBe('deny')
    expect(lookAroundToolDecision('Bash', { command: 'git log -U1 -n 1' }).decision).toBe('deny')
  })
})

describe('[R1-19] DirectToolRegistry single source of truth', () => {
  it('registers all core & collab tools consistently and supports declarative custom tool registration', () => {
    expect(defaultDirectToolRegistry.has('read_file')).toBe(true)
    expect(defaultDirectToolRegistry.has('teammate_send')).toBe(true)
    expect(defaultDirectToolRegistry.isStrictReadOnly('read_file')).toBe(true)
    expect(defaultDirectToolRegistry.isStrictReadOnly('extract_grounded')).toBe(false)
    expect(defaultDirectToolRegistry.isReadOnly('extract_grounded')).toBe(true)
    expect(defaultDirectToolRegistry.isEditTool('write_file')).toBe(true)
    expect(defaultDirectToolRegistry.isEditTool('edit_file')).toBe(true)
    expect(defaultDirectToolRegistry.isUntrustedOutput('a2a_delegate')).toBe(true)
    expect(defaultDirectToolRegistry.isUntrustedOutput('extract_grounded')).toBe(true)
    expect(classifyCompactToolCategory('teammate_send')).toBe('collaboration')
    expect(classifyCompactToolCategory('a2a_delegate')).toBe('a2a')
    expect(classifyCompactToolCategory('mcp__crm__get_deal')).toBe('mcp')

    const custom = createDefaultDirectToolRegistry().register({
      name: 'custom_audit_probe',
      accessKind: 'read_only',
      compactCategory: 'dev_code',
      untrustedOutput: true
    })
    expect(custom.has('custom_audit_probe')).toBe(true)
    expect(custom.isReadOnly('custom_audit_probe')).toBe(true)
    expect(custom.isUntrustedOutput('custom_audit_probe')).toBe(true)
    expect(defaultDirectToolRegistry.has('custom_audit_probe')).toBe(false)
  })
})
