import { resolve } from 'node:path'
import type { Plugin, Rollup } from 'vite'

type ModuleInfoLookup = (id: string) => Rollup.ModuleInfo | null

const HTML_ENTRY_BITS = [
  { bit: 1, path: resolve('src/renderer/index.html') },
  { bit: 2, path: resolve('src/renderer/web-index.html') },
  { bit: 4, path: resolve('src/renderer/popout.html') },
  { bit: 8, path: resolve('src/renderer/space.html') }
] as const

const MASK_GROUP_PREFIX: Record<number, string> = {
  1: 'boot-desktop',
  2: 'boot-web',
  3: 'boot-desktop-web',
  4: 'boot-popout',
  5: 'boot-index-popout',
  6: 'boot-web-popout',
  7: 'boot-iwp',
  8: 'boot-space',
  9: 'boot-index-space',
  10: 'boot-web-space',
  11: 'boot-iws',
  12: 'boot-popout-space',
  13: 'boot-ips',
  14: 'boot-wps',
  15: 'boot-all'
}

const TIERS = [
  { suffix: 'vendor', priority: 30 },
  { suffix: 'shared', priority: 20 },
  { suffix: 'app', priority: 10 }
] as const

const JS_MODULE_EXT_RE = /\.(?:[cm]?[jt]sx?|json)$/

function normalizeId(id: string): string {
  return id.replaceAll('\\', '/')
}

function isGroupableBootModule(id: string): boolean {
  if (id.startsWith('\0') || id.includes('?')) {
    return false
  }
  return JS_MODULE_EXT_RE.test(id)
}

function popcount(mask: number): number {
  let count = 0
  let value = mask
  while (value > 0) {
    count += value & 1
    value >>= 1
  }
  return count
}

function collectStaticReachable(
  startIds: Iterable<string>,
  getModuleInfo: ModuleInfoLookup
): Set<string> {
  const visited = new Set<string>()
  const stack = [...startIds]
  while (stack.length > 0) {
    const id = stack.pop()!
    if (visited.has(id)) {
      continue
    }
    const info = getModuleInfo(id)
    if (!info) {
      continue
    }
    visited.add(id)
    for (const dep of info.importedIds) {
      if (!visited.has(dep)) {
        stack.push(dep)
      }
    }
  }
  return visited
}

function resolveTierSuffix(normalizedId: string): 'vendor' | 'shared' | 'app' {
  if (normalizedId.includes('/node_modules/')) {
    return 'vendor'
  }
  if (normalizedId.includes('/src/shared/')) {
    return 'shared'
  }
  return 'app'
}

const BOOT_GROUP_SPECS: readonly { name: string; priority: number }[] = (() => {
  const specs: { name: string; priority: number }[] = []
  for (let mask = 1; mask <= 15; mask += 1) {
    const prefix = MASK_GROUP_PREFIX[mask]
    const basePriority = popcount(mask) * 100
    for (const tier of TIERS) {
      specs.push({
        name: `${prefix}-${tier.suffix}`,
        priority: basePriority + tier.priority
      })
    }
  }
  // Higher priority first so downward-closed supersets always claim dependencies before subsets.
  return specs.sort((a, b) => b.priority - a.priority)
})()

export type RendererBootChunkGrouping = {
  plugin: Plugin
  codeSplitting: {
    groups: {
      name: string
      priority: number
      test: (id: string) => boolean
    }[]
  }
}

/**
 * Consolidates static boot micro-chunks by exact HTML entry reachability bitmask so each HTML entry
 * keeps its own isolated entry chunk in manifest.json and never loads another entry's exclusive code.
 */
export function createRendererBootChunkGrouping(): RendererBootChunkGrouping {
  const chunkByModuleId = new Map<string, string>()

  const plugin: Plugin = {
    name: 'pelago-renderer-boot-chunk-groups',
    buildEnd() {
      chunkByModuleId.clear()
      const getModuleInfo: ModuleInfoLookup = (id) => this.getModuleInfo(id)

      const entryIdByBit = new Map<number, string>()
      const protectedEntryIds = new Set<string>()

      for (const id of this.getModuleIds()) {
        const info = getModuleInfo(id)
        if (!info?.isEntry) {
          continue
        }
        protectedEntryIds.add(id)
        const resolved = resolve(id.split('?')[0])
        const htmlEntry = HTML_ENTRY_BITS.find((entry) => entry.path === resolved)
        if (!htmlEntry) {
          continue
        }
        entryIdByBit.set(htmlEntry.bit, id)
        // Keep each HTML entry's direct root script (main.tsx, popout.tsx, space.tsx, web/main.tsx) as its entry chunk.
        for (const directImport of info.importedIds) {
          protectedEntryIds.add(directImport)
        }
      }

      if (entryIdByBit.size === 0) {
        return
      }

      const maskByModuleId = new Map<string, number>()
      for (const [bit, entryId] of entryIdByBit) {
        const reachable = collectStaticReachable([entryId], getModuleInfo)
        for (const id of reachable) {
          maskByModuleId.set(id, (maskByModuleId.get(id) ?? 0) | bit)
        }
      }

      for (const [id, mask] of maskByModuleId) {
        if (protectedEntryIds.has(id) || !isGroupableBootModule(id)) {
          continue
        }
        const prefix = MASK_GROUP_PREFIX[mask]
        if (!prefix) {
          continue
        }
        const tier = resolveTierSuffix(normalizeId(id))
        chunkByModuleId.set(id, `${prefix}-${tier}`)
      }
    }
  }

  return {
    plugin,
    codeSplitting: {
      groups: BOOT_GROUP_SPECS.map(({ name, priority }) => ({
        name,
        priority,
        test: (id: string) => chunkByModuleId.get(id) === name
      }))
    }
  }
}
