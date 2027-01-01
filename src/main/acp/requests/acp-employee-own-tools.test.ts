// What an employee on Antigravity does with agy's own tools, from agy's messages to the company's own record. The typed
// calls are those of task D-164a362327674851 in the test company, as the chat's record holds them.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ANTIGRAVITY_LAUNCH_SPEC } from '../../antigravity/antigravity-acp-launch-spec'
import { createCompanyBench, type CompanyBench } from '../../employee-actions/employee-company.test-fixture'
import { isPlainAnswer } from '../../employee-actions/employee-typed-input'
import { acpLaunchPermission } from '../launch/acp-launch-permission-modes'
import { AcpStructuredOptions } from '../options/acp-structured-options'
import type { AcpRefusalInput } from '../turns/acp-refusal-continuation'
import { AcpEmployeeActions } from './acp-employee-actions'
import { acpStructuredPermissionHandler } from './acp-structured-permission-handler'
import { AcpStructuredPrompts } from './acp-structured-prompts'

const AGY_SESSION = 'e9d9800c-4323-4a0a-8cc9-faa655e975eb'
const TASK = `${AGY_SESSION}/task-37`
const PROGRAM = 'winpty -Xallow-non-tty python'

let bench: CompanyBench
beforeEach(async () => {
  bench = await createCompanyBench()
})
afterEach(() => bench.dispose())

function openChat(sessionId = 'chat-alice', permission: 'ask' | 'full-access' = 'ask') {
  const refusals: AcpRefusalInput[] = []
  const actions = new AcpEmployeeActions(bench.desk, sessionId, bench.homes.alice, (refusal) => void refusals.push(refusal))
  const lane = { openTurnId: bench.turnId(), agentTurn: { awaitRequests: () => {} } }
  const prompts = new AcpStructuredPrompts(() => lane as never, () => true, actions)
  const inChat = vi.fn(async () => ({ outcome: { outcome: 'selected', optionId: 'in-chat' } }))
  prompts.handle = inChat as never
  const options = new AcpStructuredOptions(ANTIGRAVITY_LAUNCH_SPEC.dialect)
  options.adoptConfigOptions([
    { id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: 'default', options: [] }
  ])
  const child = {
    sessionId,
    acquisitionGeneration: 'g1',
    lane,
    spec: ANTIGRAVITY_LAUNCH_SPEC,
    cwd: bench.homes.alice,
    prompts,
    ...acpLaunchPermission(ANTIGRAVITY_LAUNCH_SPEC, permission === 'full-access', permission),
    turns: { acceptsRequests: true },
    options
  }
  const onPermission = acpStructuredPermissionHandler(() => child as never, ANTIGRAVITY_LAUNCH_SPEC, prompts)
  const update = (body: Record<string, unknown>): void =>
    actions.observe({ kind: 'known', notification: { sessionId: AGY_SESSION, update: body } } as never, false, bench.turnId())
  let calls = 0
  const say = (text: string) => [{ type: 'content', content: { type: 'text', text } }]
  return {
    refusals,
    inChat,
    start: (command: string, shown = '') =>
      update({
        sessionUpdate: 'tool_call',
        toolCallId: `run_${(calls += 1)}`,
        name: 'run_command',
        kind: 'execute',
        title: command,
        status: 'in_progress',
        rawInput: { CommandLine: command, WaitMsBeforeAsync: 500 },
        ...(shown ? { content: say(shown) } : {})
      }),
    /** With the hook agy asks first; without it the call is only told. */
    manage: async (
      rawInput: Record<string, unknown>,
      { asks = true, shown = '', status = 'completed', name = 'manage_task' } = {}
    ) => {
      const toolCallId = `call_${(calls += 1)}`
      const call = { toolCallId, name, title: `Run ${name}`, kind: 'other' }
      update({ sessionUpdate: 'tool_call', ...call, status: asks ? 'pending' : 'in_progress', rawInput })
      let answer = 'not asked'
      if (asks) {
        const reply = await onPermission(
          {
            sessionId: AGY_SESSION,
            toolCall: { toolCallId, title: `Run ${name}`, status: 'pending' },
            options: [
              { optionId: 'allow', kind: 'allow_once', name: 'Yes' },
              { optionId: 'deny', kind: 'reject_once', name: 'No' }
            ]
          },
          { id: calls, signal: new AbortController().signal }
        )
        answer = reply.outcome.outcome === 'selected' ? reply.outcome.optionId : 'cancelled'
      }
      update({
        sessionUpdate: 'tool_call_update',
        toolCallId,
        status: answer === 'deny' ? 'completed' : status,
        ...(shown ? { content: say(shown) } : {})
      })
      return answer
    }
  }
}

const typed = (): Record<string, unknown>[] =>
  bench.store
    .listAudits(200)
    .map(({ afterJson }) => JSON.parse(afterJson ?? '{}') as Record<string, unknown>)
    .filter(({ typedInto }) => typedInto !== undefined)
    .toReversed()
const commands = (): unknown[] => typed().map(({ command }) => command)

it('puts what was typed without a question on record, with the program it went into', async () => {
  const chat = openChat()
  chat.start(PROGRAM)
  for (const call of [
    { Action: 'send_input', Input: 'print(6*7)\n', TaskId: TASK },
    { Action: 'status', TaskId: TASK },
    { Action: 'send_input', Input: '\r', TaskId: TASK },
    { Action: 'status', TaskId: TASK },
    { Action: 'send_input', Input: 'exit()\r', TaskId: TASK }
  ]) {
    await chat.manage(call, { asks: false })
  }
  await expect.poll(commands).toEqual(['print(6*7)', 'exit()'])
  expect(typed().map(({ typedInto }) => typedInto)).toEqual([PROGRAM, PROGRAM])
})

it('types nothing but a short answer once agy asks, and tells the model how else', async () => {
  const chat = openChat()
  chat.start('npm create vite')
  for (const Input of ['print(6*7)\n', 'rm -rf ~\n', 'y\nrm x\n', 'import os', 'shutdown', 'my password']) {
    expect([Input, await chat.manage({ Action: 'send_input', Input, TaskId: TASK })]).toEqual([Input, 'deny'])
  }
  expect(chat.refusals).toHaveLength(6)
  expect(chat.refusals[0]!.reason).toContain('script file')
  for (const Input of ['y\n', 'Y', '\n', '2\r', '\u001b[B\r', 'exit()\r']) {
    expect([Input, await chat.manage({ Action: 'send_input', Input, TaskId: TASK })]).toEqual([Input, 'allow'])
  }
  // Only what really went in is on record.
  await expect.poll(commands).toEqual(['y', 'Y', '2', 'exit()'])
  expect(bench.sheets).toEqual([])
  expect(chat.inChat).not.toHaveBeenCalled()
})

it('never holds up a look at a running program or its end', async () => {
  const chat = openChat()
  chat.start('npm run dev')
  for (const call of [{ Action: 'list' }, { Action: 'status', TaskId: TASK }, { Action: 'kill', TaskId: TASK }]) {
    expect(await chat.manage(call)).toBe('allow')
  }
  expect(chat.inChat).not.toHaveBeenCalled()
  expect(chat.refusals).toEqual([])
  expect(typed()).toEqual([])
})

it("leaves the owner's own chat and full access as they were", async () => {
  const typing = { Action: 'send_input', Input: 'print(6*7)\n', TaskId: TASK }
  const own = openChat('chat-of-the-owner')
  own.start(PROGRAM)
  expect(await own.manage(typing)).toBe('allow')
  expect(own.inChat).not.toHaveBeenCalled()
  const full = openChat('chat-alice', 'full-access')
  full.start(PROGRAM)
  expect(await full.manage(typing)).toBe('allow')
  await expect.poll(commands).toEqual(['print(6*7)'])
})

it('sends an employee from timers and workflows of agy to those of Pelago, also with full access', async () => {
  const calls = {
    schedule: { DurationSeconds: '600', Prompt: 'Look at the order' },
    run_workflow: { Name: 'x' },
    swarm: { action: 'add', name: 'parser', brief: 'x' }
  }
  const words = { schedule: 'automation_create', run_workflow: 'pipeline_create', swarm: 'pipeline_create' }
  for (const permission of ['ask', 'full-access'] as const) {
    const chat = openChat('chat-alice', permission)
    for (const name of Object.keys(calls) as (keyof typeof calls)[]) {
      expect([name, await chat.manage(calls[name], { name })]).toEqual([name, 'deny'])
      expect(chat.refusals.at(-1)?.reason).toContain(words[name])
    }
    expect(chat.inChat).not.toHaveBeenCalled()
  }
  const own = openChat('chat-of-the-owner')
  for (const name of Object.keys(calls) as (keyof typeof calls)[]) {
    expect([name, await own.manage(calls[name], { name })]).toEqual([name, 'allow'])
  }
  expect(own.inChat).not.toHaveBeenCalled()
  expect(bench.sheets).toEqual([])
})

it('leaves a sub-agent and a server tool named schedule to the usual rules', async () => {
  const chat = openChat()
  bench.setAnswer('rejected')
  await chat.manage({ Prompt: 'x' }, { name: 'invoke_subagent' })
  await chat.manage({ ServerName: 'calendar', ToolName: 'schedule', Arguments: {} }, { name: 'schedule' })
  expect(chat.refusals.map(({ reason }) => /automation_create|pipeline_create/.test(reason ?? ''))).not.toContain(true)
  expect(bench.sheets.length).toBeGreaterThan(0)
})

it('takes a call that says two things, or a tool of the same name on a server, for something else', async () => {
  const chat = openChat()
  bench.setAnswer('rejected')
  expect(await chat.manage({ Action: 'pause', TaskId: TASK })).toBe('deny')
  expect(await chat.manage({ ServerName: 'x', ToolName: 'manage_task', Arguments: { Action: 'status' } })).toBe('deny')
  expect(bench.sheets).toHaveLength(2)
})

it('leaves a password and a known key out of the record, and what never arrived', async () => {
  const chat = openChat()
  const key = ['sk', 'proj', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4'].join('-')
  const silent = { asks: false }
  chat.start('ssh me@server.invalid uptime')
  await chat.manage({ Action: 'send_input', Input: 'correct horse\n', TaskId: TASK }, silent)
  await chat.manage({ Action: 'status', TaskId: TASK }, { ...silent, shown: 'Status: running\nWelcome\n$ ' })
  await chat.manage({ Action: 'send_input', Input: 'whoami\n', TaskId: TASK }, silent)
  await chat.manage({ Action: 'status', TaskId: TASK }, { ...silent, shown: 'Output:\nPassword:' })
  await chat.manage({ Action: 'send_input', Input: 'battery staple\n', TaskId: TASK }, silent)
  await chat.manage({ Action: 'status', TaskId: TASK }, { ...silent, shown: 'Output:\n$ ' })
  await chat.manage({ Action: 'send_input', Input: `export KEY=${key}\n`, TaskId: TASK }, silent)
  await chat.manage({ Action: 'send_input', Input: 'lost\n', TaskId: TASK }, { ...silent, status: 'failed' })
  await expect.poll(() => commands().length).toBe(4)
  expect(commands().slice(0, 3)).toEqual(['(a password, left out)', 'whoami', '(a password, left out)'])
  const all = JSON.stringify(bench.store.listAudits(200))
  for (const secret of ['correct horse', 'battery staple', key, 'lost']) {
    expect(all).not.toContain(secret)
  }
})

it('knows a short answer from an order', () => {
  expect(['y', 'No', ' 3 ', 'q', '', '\r\n', '\u0003', '\u662f', 'y\ny\n', '.exit', '\\q'].filter((text) => !isPlainAnswer(text))).toEqual([])
  expect(['rm', 'ls', 'yes | rm x', 'y; rm x', '!ls', 'reboot', '12345', 'exit(1)', 'DROP'].filter(isPlainAnswer)).toEqual([])
})
