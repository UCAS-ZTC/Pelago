import { afterEach, describe, expect, it, vi } from 'vitest'

const electronMocks = vi.hoisted(() => ({
  write: vi.fn(async () => {}),
  readText: vi.fn(() => ''),
  clear: vi.fn(),
  clipboardItems: [] as Record<string, Blob>[]
}))

vi.mock('electron', () => ({
  app: { on: vi.fn() },
  clipboard: {
    write: electronMocks.write,
    readText: electronMocks.readText,
    clear: electronMocks.clear
  },
  ClipboardItem: class FakeClipboardItem {
    readonly items: Record<string, Blob>
    constructor(items: Record<string, Blob>) {
      this.items = items
      electronMocks.clipboardItems.push(items)
    }
  }
}))

vi.mock('./clipboard-text-publisher', () => ({
  publishClipboardText: vi.fn(async () => {})
}))

import { writeConcealedSecretClipboardText } from './clipboard-secret-clear'

const originalPlatform = process.platform

afterEach(() => {
  Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
  electronMocks.write.mockClear()
  electronMocks.clipboardItems.length = 0
})

describe('clipboard-secret-clear Windows cloud clipboard exclusion (P2-46)', () => {
  it('writes ExcludeClipboardContentFromMonitorProcessing, CanIncludeInClipboardHistory, and CanUploadToCloudClipboard on win32', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    await writeConcealedSecretClipboardText(['secret', 'payload', '01'].join('-'))

    expect(electronMocks.write).toHaveBeenCalledTimes(1)
    const items = electronMocks.clipboardItems[0]!
    expect(Object.keys(items)).toContain('text/plain')
    expect(Object.keys(items)).toContain(
      'electron application/osclipboard;format="ExcludeClipboardContentFromMonitorProcessing"'
    )
    expect(Object.keys(items)).toContain(
      'electron application/osclipboard;format="CanIncludeInClipboardHistory"'
    )
    expect(Object.keys(items)).toContain(
      'electron application/osclipboard;format="CanUploadToCloudClipboard"'
    )
    const cloudBytes = new Uint8Array(
      await items['electron application/osclipboard;format="CanUploadToCloudClipboard"']!.arrayBuffer()
    )
    expect([...cloudBytes]).toEqual([0, 0, 0, 0])
  })
})
