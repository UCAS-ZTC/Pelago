// The agent's program stays open after a turn. Taken for a running turn, it made a workflow step wait for ever: the
// turn that answered was thrown away as the one that had asked.
import { afterEach, expect, it, vi } from 'vitest'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import * as registry from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { buildQuestionRuntimeDeps } from './pelago-delegation-question-runtime-deps'

afterEach(() => vi.restoreAllMocks())

it.each([
  ['a turn runs', { working: true, actionablePrompts: [] }, true],
  ['the program is open but idle', { working: false, actionablePrompts: [] }, false],
  ['nothing is known of the chat', undefined, false]
])('says whether a turn runs when %s', (_when, work, running) => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these two are read
  const host = { agentRunning: () => true, publishedWork: () => work } as unknown as ReturnType<
    typeof registry.getStructuredAgentSessionHost
  >
  vi.spyOn(registry, 'getStructuredAgentSessionHost').mockReturnValue(host)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this question asks nothing of the runtime
  const deps = buildQuestionRuntimeDeps(() => ({}) as OrcaRuntimeService)
  expect(deps.isTurnRunning('chat')).toBe(running)
})
