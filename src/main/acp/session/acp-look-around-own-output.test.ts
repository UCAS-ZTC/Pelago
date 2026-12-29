// Antigravity saves a long output of its own tools to a file of the run and reads it again. The guard of a look took
// that for a look outside and stopped the whole run; it is the run's own.
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { ANTIGRAVITY_LAUNCH_SPEC } from '../../antigravity/antigravity-acp-launch-spec'
import { clearLookAroundReadOnlyViolation } from '../../bots/bot-look-around-violation'
import type { AcpSessionEvent } from '../protocol/acp-session-events'
import { createAcpLookAroundGuard } from './acp-look-around-guard'

let root = ''
let home = ''
let run = ''
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'agy-own-output-')))
  home = join(root, '.orca', 'bots', 'bot-1')
  run = join(root, '.orca', 'antigravity-read-only', 'run-1')
  for (const dir of [home, join(run, 'antigravity-acp', 'brain', 'c1', '.system_generated', 'steps', '3')]) {
    await mkdir(dir, { recursive: true })
  }
  await writeFile(join(run, 'antigravity-acp', 'brain', 'c1', '.system_generated', 'steps', '3', 'output.txt'), 'x')
  await writeFile(join(run, 'antigravity-acp', 'oauth_creds.json'), 'x')
})
afterEach(async () => {
  clearLookAroundReadOnlyViolation('look-1')
  await rm(root, { recursive: true, force: true })
})

async function readsUnasked(path: string): Promise<string[]> {
  const violations: string[] = []
  const guard = createAcpLookAroundGuard({
    sessionId: 'look-1',
    folder: home,
    spec: { ...ANTIGRAVITY_LAUNCH_SPEC, ownOutputDir: join(run, 'antigravity-acp', 'brain') },
    onViolation: (reason) => violations.push(reason)
  })
  await guard.preloadScope()
  guard.observeEvent({
    kind: 'known',
    notification: {
      sessionId: 's1',
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 't1',
        kind: 'read',
        status: 'completed',
        title: 'read_file',
        rawInput: { Path: path, StartLine: 1, EndLine: 800 },
        locations: [{ path }]
      }
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the guard reads only these fields of a call.
  } as unknown as AcpSessionEvent)
  await new Promise((resolve) => setTimeout(resolve, 80))
  guard.dispose()
  return violations
}

it('reads the outputs of its own run again', async () => {
  expect(
    await readsUnasked(join(run, 'antigravity-acp', 'brain', 'c1', '.system_generated', 'steps', '3', 'output.txt'))
  ).toEqual([])
})

it('is still stopped at the sign-in of that run, and at anything else outside', async () => {
  expect(await readsUnasked(join(run, 'antigravity-acp', 'oauth_creds.json'))).toHaveLength(1)
  expect(await readsUnasked(join(root, 'elsewhere.txt'))).toHaveLength(1)
})

it.skipIf(process.platform === 'win32')('is stopped at a link that leads out of it', async () => {
  await writeFile(join(root, 'elsewhere.txt'), 'x')
  const link = join(run, 'antigravity-acp', 'brain', 'c1', 'link.txt')
  await symlink(join(root, 'elsewhere.txt'), link)
  expect(await readsUnasked(link)).toHaveLength(1)
})
