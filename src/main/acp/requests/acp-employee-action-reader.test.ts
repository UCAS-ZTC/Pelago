import { expect, it } from 'vitest'
import { acpCallFileChanges, mergeAcpCall, readAcpEmployeeAction } from './acp-employee-action-reader'

const read = (...updates: Parameters<typeof mergeAcpCall>[1][]) =>
  readAcpEmployeeAction(updates.reduce(mergeAcpCall, undefined as never) as never)

it('reads the calls agy makes', () => {
  expect(
    read(
      { kind: 'execute', title: 'pelago bot list', rawInput: { CommandLine: 'pelago bot list' } },
      { title: 'pelago bot list' }
    )
  ).toEqual({ kind: 'command', command: 'pelago bot list' })
  expect(
    read({
      kind: 'execute',
      title: 'MCP Tool list_orders',
      rawInput: { Arguments: { date: '2026-12-29' }, ServerName: 'shop-orders', ToolName: 'list_orders' }
    })
  ).toEqual({
    kind: 'tool',
    server: 'shop-orders',
    tool: 'list_orders',
    args: { date: '2026-12-29' }
  })
  expect(
    read({ kind: 'edit', name: 'edit_file', rawInput: { Path: '/h/a.md', Target: 'x', Replacement: 'y' } })
  ).toEqual({ kind: 'write', paths: ['/h/a.md'] })
  expect(read({ kind: 'search', name: 'search_web', rawInput: { query: 'coffee' } })).toEqual({
    kind: 'search',
    query: 'coffee'
  })
  expect(read({ kind: 'search', title: 'Search', rawInput: { query: 'Pelago status' } })).toEqual({
    kind: 'search',
    query: 'Pelago status'
  })
  expect(read({ kind: 'read', rawInput: { Path: '/h/notes.md' } })).toEqual({
    kind: 'read',
    paths: ['/h/notes.md']
  })
  expect(
    read({
      kind: 'search',
      name: 'search_web',
      rawInput: { query: 'coffee', domain: 'docs.python.org' }
    })
  ).toEqual({
    kind: 'search',
    query: 'coffee',
    domains: ['docs.python.org']
  })
  expect(
    read({
      kind: 'read',
      name: 'read_url_content',
      rawInput: { uri: 'https://docs.python.org/3/' }
    })
  ).toEqual({
    kind: 'fetch',
    url: 'https://docs.python.org/3/'
  })
})

it('calls anything it cannot be sure of unclear', () => {
  const unclear = [
    // Only a title says what runs.
    [{ kind: 'execute' as const, title: 'pelago bot list' }],
    // Two inputs that disagree.
    [{ kind: 'execute' as const, rawInput: { command: 'ls' } }, { rawInput: { command: 'rm -rf x' } }],
    // A command under the name of something else.
    [{ kind: 'read' as const, rawInput: { path: 'a.md', command: 'rm a.md' } }],
    [{ kind: 'execute' as const, rawInput: { command: ['rm', '-rf', 'x'] } }],
    [{ kind: 'execute' as const, rawInput: 'rm -rf x' }],
    [{ kind: 'edit' as const, title: 'Edit' }],
    [{ kind: 'read' as const, rawInput: { uri: 'https://example.com' } }],
    [{ kind: 'other' as const, title: 'Something' }],
    [{ kind: 'move' as const, rawInput: { from: 'a', to: 'b' } }]
  ]
  for (const updates of unclear) {
    expect(read(...updates).kind, JSON.stringify(updates)).toBe('unclear')
  }
})

it('counts every path of a call, wherever it stands', () => {
  expect(
    read({
      kind: 'edit',
      rawInput: { path: 'a.md', backup: '/etc/x' },
      locations: [{ path: '/h/b.md' }],
      content: [{ type: 'diff', path: '/h/c.md', newText: '' }]
    })
  ).toEqual({ kind: 'write', paths: ['a.md', '/etc/x', '/h/b.md', '/h/c.md'], emptiesFile: true })
})

it('reads the two ways agy names one Windows file as one, and leaves such a folder alone elsewhere', () => {
  const written = (inputPath: string, path: string) =>
    mergeAcpCall(undefined, {
      kind: 'edit',
      title: `File ${path}`,
      rawInput: { Content: 'NEW\n', Overwrite: true, Path: inputPath },
      content: [{ type: 'diff', path, oldText: 'one\n', newText: 'NEW\n' }]
    })
  const onWindows = written('D:\\work\\old.txt', '/D:/work/old.txt')
  expect(readAcpEmployeeAction(onWindows)).toEqual({
    kind: 'write',
    paths: ['D:\\work\\old.txt'],
    wholeFile: true
  })
  expect(acpCallFileChanges(onWindows)).toMatchObject([{ path: 'D:/work/old.txt', oldText: 'one\n' }])
  if (process.platform !== 'win32') {
    const elsewhere = written('/work/old.txt', '/D:/work/old.txt')
    expect(readAcpEmployeeAction(elsewhere)).toEqual({
      kind: 'write',
      paths: ['/work/old.txt', '/D:/work/old.txt'],
      wholeFile: true
    })
  }
})

it('preserves earlier diff content across text-only closing updates and extracts file changes', () => {
  const merged = [
    {
      kind: 'edit' as const,
      rawInput: { path: '/h/a.md' },
      content: [{ type: 'diff' as const, path: '/h/a.md', oldText: 'old', newText: 'new' }]
    },
    {
      content: [{ type: 'content' as const, content: { type: 'text' as const, text: 'done' } }]
    }
  ].reduce(mergeAcpCall, undefined as never)
  expect(acpCallFileChanges(merged)).toEqual([
    { kind: 'acp_diff', path: '/h/a.md', oldText: 'old', newText: 'new' }
  ])
})
