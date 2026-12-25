import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OrcaRuntimeService } from '../../orca-runtime'
import type { RpcContext } from '../core'
import { PELAGO_ARTIFACTS_METHODS } from './pelago-artifacts-methods'

function getMethod(
  name:
    | 'pelago.artifacts.verify'
    | 'pelago.artifacts.extract'
    | 'pelago.artifacts.get'
    | 'pelago.artifacts.list'
    | 'pelago.artifacts.remove'
    | 'pelago.artifacts.linkMemory'
) {
  const method = PELAGO_ARTIFACTS_METHODS.find((entry) => entry.name === name)
  if (!method) {
    throw new Error(`Missing RPC method ${name}`)
  }
  return method
}

describe('[Sec M-4] pelago.artifacts.{verify,extract} host path confinement', () => {
  let tempRoot: string
  let outsideFile: string
  let worktreeDir: string

  beforeEach(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'pelago-sec-m4-'))
    outsideFile = join(tempRoot, 'secret-host.txt')
    worktreeDir = join(tempRoot, 'wt-allowed')
    await writeFile(outsideFile, 'Revenue was $4.2M in Q1.\n', 'utf8')
    await mkdtemp(join(tempRoot, 'wt-check-'))
    await rm(worktreeDir, { recursive: true, force: true })
    await import('node:fs/promises').then((fs) => fs.mkdir(worktreeDir, { recursive: true }))
  })

  afterEach(async () => {
    await rm(tempRoot, { recursive: true, force: true })
  })

  function makeContext(overrides: Partial<RpcContext> = {}): RpcContext {
    const savedArtifacts: unknown[] = []
    const runtime = {
      bots: { list: () => [] },
      listFolderWorkspaces: () => [],
      listManagedWorktrees: async () => ({
        worktrees: [{ id: 'wt-1', path: worktreeDir }]
      }),
      pelagoPipelines: {
        findActiveStepBySession: async () => null
      },
      pelagoArtifacts: {
        save: vi.fn(async (artifact: unknown) => {
          savedArtifacts.push(artifact)
          return artifact
        }),
        get: vi.fn(async () => ({
          artifactId: 'art-1',
          producerBotId: 'bot-a',
          spans: [],
          sourceSnapshot: 'CONFIDENTIAL'
        })),
        list: vi.fn(async () => []),
        remove: vi.fn(async () => true),
        linkMemoryProvenance: vi.fn(async () => ({ id: 'prov-1' }))
      }
    } as unknown as OrcaRuntimeService

    return {
      runtime,
      caller: { kind: 'desktop' },
      ...overrides
    }
  }

  it('rejects paired mobile device calling pelago.artifacts.verify or extract with filePath and no worktreeId', async () => {
    const verifyMethod = getMethod('pelago.artifacts.verify')
    const extractMethod = getMethod('pelago.artifacts.extract')
    const pairedContext = makeContext({
      caller: { kind: 'paired-device', deviceId: 'phone-device-1' },
      pairedDeviceId: 'phone-device-1',
      callerScope: { kind: 'mobile' }
    })

    await expect(
      verifyMethod.handler(
        {
          title: 'Phone probe',
          filePath: outsideFile,
          claims: [{ extractionClass: 'fact', extractionText: '$4.2M' }]
        } as never,
        pairedContext
      )
    ).rejects.toThrow(/restricted to the local desktop or CLI owner/i)

    await expect(
      extractMethod.handler(
        {
          title: 'Phone extract probe',
          filePath: outsideFile,
          instructions: 'Extract all text'
        } as never,
        pairedContext
      )
    ).rejects.toThrow(/restricted to the local desktop or CLI owner/i)
  })

  it('rejects plugin callers and missing callers unconditionally across all pelago.artifacts.* methods (R2-01)', async () => {
    const verifyMethod = getMethod('pelago.artifacts.verify')
    const extractMethod = getMethod('pelago.artifacts.extract')
    const getArtifact = getMethod('pelago.artifacts.get')
    const listArtifacts = getMethod('pelago.artifacts.list')
    const removeArtifact = getMethod('pelago.artifacts.remove')
    const linkMemory = getMethod('pelago.artifacts.linkMemory')

    const pluginContext = makeContext({
      plugin: { key: 'thirdparty.demo', name: 'Demo Plugin' }
    })
    const missingCallerContext = makeContext({ caller: undefined })

    for (const ctx of [pluginContext, missingCallerContext]) {
      await expect(
        verifyMethod.handler(
          {
            title: 'Plugin probe',
            filePath: outsideFile,
            claims: [{ extractionClass: 'fact', extractionText: '$4.2M' }]
          } as never,
          ctx
        )
      ).rejects.toThrow(/requires an authenticated desktop, CLI, or verified local bot caller/i)

      await expect(
        extractMethod.handler(
          {
            title: 'Plugin extract probe',
            filePath: outsideFile,
            instructions: 'Extract secrets'
          } as never,
          ctx
        )
      ).rejects.toThrow(/requires an authenticated desktop, CLI, or verified local bot caller/i)

      await expect(getArtifact.handler({ artifactId: 'art-1' } as never, ctx)).rejects.toThrow(
        /requires an authenticated/i
      )
      await expect(listArtifacts.handler({} as never, ctx)).rejects.toThrow(/requires an authenticated/i)
      await expect(removeArtifact.handler({ artifactId: 'art-1' } as never, ctx)).rejects.toThrow(
        /requires an authenticated/i
      )
      await expect(
        linkMemory.handler({ artifactId: 'art-1', scopeKey: 'shared', factText: 'x' } as never, ctx)
      ).rejects.toThrow(/requires an authenticated/i)
    }

    // Browser-paired clients cannot dump sourceSnapshots, list cross-employee artifacts, delete, or link shared memory.
    const browserCtx = makeContext({
      caller: { kind: 'paired-device', deviceId: 'br-1' },
      pairedDeviceId: 'br-1',
      callerScope: { kind: 'runtime-paired', grants: [], browser: true }
    })
    await expect(getArtifact.handler({ artifactId: 'art-1' } as never, browserCtx)).rejects.toThrow(
      /Browser-paired/i
    )
    await expect(listArtifacts.handler({} as never, browserCtx)).rejects.toThrow(/Browser-paired/i)
    await expect(removeArtifact.handler({ artifactId: 'art-1' } as never, browserCtx)).rejects.toThrow()
    await expect(
      linkMemory.handler({ artifactId: 'art-1', scopeKey: 'shared', factText: 'x' } as never, browserCtx)
    ).rejects.toThrow()
  })

  it('enforces allowedRoots containment when a paired mobile device passes a worktreeId with an outside absolute path', async () => {
    const verifyMethod = getMethod('pelago.artifacts.verify')
    const pairedContext = makeContext({
      caller: { kind: 'paired-device', deviceId: 'phone-device-1' },
      pairedDeviceId: 'phone-device-1',
      callerScope: { kind: 'mobile' }
    })

    await expect(
      verifyMethod.handler(
        {
          title: 'Traversal probe',
          worktreeId: 'wt-1',
          filePath: outsideFile,
          claims: [{ extractionClass: 'fact', extractionText: '$4.2M' }]
        } as never,
        pairedContext
      )
    ).rejects.toThrow(/confined to the active workspace/i)
  })

  it('still allows the local desktop owner to verify an absolute local file without worktreeId', async () => {
    const verifyMethod = getMethod('pelago.artifacts.verify')
    const localOwnerContext = makeContext()

    const result = (await verifyMethod.handler(
      {
        title: 'Local Owner Verification',
        filePath: outsideFile,
        claims: [{ extractionClass: 'metric', extractionText: '$4.2M' }]
      } as never,
      localOwnerContext
    )) as { artifact: { title: string; verification: { verdict: string; groundedCount: number } } }

    expect(result.artifact.title).toBe('Local Owner Verification')
    expect(result.artifact.verification.verdict).toBe('verified')
    expect(result.artifact.verification.groundedCount).toBe(1)
  })
})
