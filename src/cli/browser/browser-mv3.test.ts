import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BROWSER_MV3_HANDLERS } from './browser-mv3'
import { COMMAND_SPECS } from '../specs'
import { findCommandSpec } from '../arguments/args'

describe('pelago browser MV3 CLI commands', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    vi.restoreAllMocks()
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('registers all 9 pelago browser MV3 subcommands in COMMAND_SPECS', () => {
    const expected = [
      ['browser', 'status'],
      ['browser', 'tabs'],
      ['browser', 'open'],
      ['browser', 'snapshot'],
      ['browser', 'click'],
      ['browser', 'type'],
      ['browser', 'scroll'],
      ['browser', 'screenshot'],
      ['browser', 'stop']
    ]
    for (const cmdPath of expected) {
      const spec = findCommandSpec(COMMAND_SPECS, cmdPath)
      expect(spec, `missing spec for ${cmdPath.join(' ')}`).toBeDefined()
      expect(spec?.usage).not.toMatch(/Magpie|Model Fabric/i)
    }
  })

  it('dispatches RPCs cleanly for status, tabs, open, snapshot, click, type, scroll, screenshot (--out), and stop', async () => {
    const calls: { method: string; params: unknown }[] = []
    const printed: string[] = []
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      printed.push(args.map(String).join(' '))
    })

    const mockClient = {
      isRemote: false,
      call: vi.fn(async (method: string, params: unknown) => {
        calls.push({ method, params })
        if (method === 'browser.mv3.status') {
          return {
            ok: true,
            result: {
              running: true,
              port: 23041,
              connected: true,
              stoppedByUser: false,
              extensionId: 'abcdefghijklmnopabcdefghijklmnop',
              allowedExtensionIds: ['abcdefghijklmnopabcdefghijklmnop'],
              attachedTabs: [101],
              pelagoGroups: [{ title: 'Pelago', tabCount: 1 }],
              pendingTakeovers: []
            }
          }
        }
        if (method === 'browser.mv3.tabs') {
          return {
            ok: true,
            result: {
              tabs: [
                {
                  id: 101,
                  title: 'Pelago Docs',
                  url: 'https://docs.example.com',
                  active: false,
                  pelagoOwned: true,
                  attached: true,
                  groupTitle: 'Pelago'
                }
              ]
            }
          }
        }
        if (method === 'browser.mv3.open') {
          return { ok: true, result: { tabId: 101, url: 'https://docs.example.com', title: '', active: false } }
        }
        if (method === 'browser.mv3.snapshot') {
          return {
            ok: true,
            result: { tabId: 101, url: 'https://docs.example.com', title: 'Docs', text: '- button "Go" [ref=e1]', count: 1, interactive: 1 }
          }
        }
        if (method === 'browser.mv3.click' || method === 'browser.mv3.type') {
          return { ok: true, result: { ok: true, tabId: 101, ref: 'e1' } }
        }
        if (method === 'browser.mv3.scroll') {
          return { ok: true, result: { ok: true, tabId: 101, direction: 'down', pixels: 800 } }
        }
        if (method === 'browser.mv3.screenshot') {
          return {
            ok: true,
            result: {
              ok: true,
              tabId: 101,
              format: 'png',
              dataBase64: Buffer.from('PNGDATA').toString('base64'),
              width: 1280,
              height: 800,
              url: 'https://docs.example.com',
              title: 'Docs'
            }
          }
        }
        return { ok: true, result: { stopped: true, tabIds: [101] } }
      })
    }

    const tmp = mkdtempSync(path.join(tmpdir(), 'pelago-browser-cli-'))
    tempDirs.push(tmp)
    const outFile = path.join(tmp, 'shot.png')

    const ctx = (flags: Record<string, string | boolean>) => ({
      flags: new Map(Object.entries(flags)),
      positionals: [],
      client: mockClient as never,
      cwd: tmp,
      json: false
    })

    await BROWSER_MV3_HANDLERS['browser status']!(ctx({}))
    await BROWSER_MV3_HANDLERS['browser tabs']!(ctx({ session: 'agent-a' }))
    await BROWSER_MV3_HANDLERS['browser open']!(ctx({ url: 'https://docs.example.com', session: 'agent-a' }))
    await BROWSER_MV3_HANDLERS['browser snapshot']!(ctx({ tab: 't101', interactive: true }))
    await BROWSER_MV3_HANDLERS['browser click']!(ctx({ ref: 'e1', tab: '101', double: true }))
    await BROWSER_MV3_HANDLERS['browser type']!(ctx({ ref: 'e2', text: 'hello', clear: true, submit: true }))
    await BROWSER_MV3_HANDLERS['browser scroll']!(ctx({ tab: '101', direction: 'down', pixels: '800' }))
    await BROWSER_MV3_HANDLERS['browser screenshot']!(ctx({ tab: '101', format: 'png', out: outFile }))
    await BROWSER_MV3_HANDLERS['browser stop']!(ctx({ tab: '101' }))

    expect(calls.map((c) => c.method)).toEqual([
      'browser.mv3.status',
      'browser.mv3.tabs',
      'browser.mv3.open',
      'browser.mv3.snapshot',
      'browser.mv3.click',
      'browser.mv3.type',
      'browser.mv3.scroll',
      'browser.mv3.screenshot',
      'browser.mv3.stop'
    ])
    expect(calls[3]?.params).toEqual({ tab: 101, interactive: true })
    expect(calls[4]?.params).toEqual({ ref: 'e1', tab: 101, double: true })
    expect(calls[5]?.params).toEqual({ ref: 'e2', text: 'hello', clear: true, submit: true })
    expect(calls[6]?.params).toEqual({ tab: 101, direction: 'down', pixels: 800 })
    expect(readFileSync(outFile, 'utf8')).toBe('PNGDATA')
    expect(printed.join('\n')).toContain('127.0.0.1:23041')
    expect(printed.join('\n')).toContain('Scrolled down in Pelago tab t101.')
    expect(printed.join('\n')).toContain('Stopped Pelago Browser automation')
  })
})
