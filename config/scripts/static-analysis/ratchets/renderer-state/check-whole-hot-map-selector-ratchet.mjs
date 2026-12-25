import { execFileSync } from 'node:child_process'
import { globSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { runCountRatchet } from '../../ratchet-baseline/ratchet-baseline.mjs'
import { resolveOxlintInvocation } from '../../../tool-invocation/oxlint-cli-invocation.mjs'

// Ratchet whole fleet-map selectors downward: each re-renders its owner whenever any host, pane, tab or worktree changes.

const BASELINE_PATH = 'config/whole-hot-map-selector-baseline.txt'
const CONFIG_PATH = 'config/oxlint-whole-hot-map-ratchet.json'
const RULE = 'app-store-performance(no-whole-hot-map-selector)'
const FIELD = /^The whole (\w+) map /
const INDIRECT_STORE_SELECTOR_RULES = [
  {
    field: 'selectWorktreesByRepo',
    pattern:
      /\buse[A-Z][A-Za-z0-9]*Store\(\s*(?:selectWorktreesByRepo|\(\s*([A-Za-z_$][\w$]*)\s*\)\s*=>\s*selectWorktreesByRepo\(\s*\1\s*\))\s*\)/,
    // Frozen pre-existing legacy consumers outside PelagoIdeStatusBar; no new file may bypass the hot-map ratchet via selectWorktreesByRepo.
    frozenLegacyFiles: new Set([
      'src/renderer/src/pelago-shell/PelagoIdeWorkspaceTree.tsx',
      'src/renderer/src/components/activity/inbox/ActivityInbox.tsx',
      'src/renderer/src/components/automations/use-automations-page-store-state.ts',
      'src/renderer/src/components/dashboard/snapshot/useLiveDashboardSnapshot.ts',
      'src/renderer/src/components/editor/git-graph/git-graph-ref-menu.tsx',
      'src/renderer/src/components/editor/markdown-preview/surface/use-markdown-preview-source-foundation.ts',
      'src/renderer/src/components/new-workspace/branch-selection/ComposerParentWorktreePicker.tsx',
      'src/renderer/src/components/setup-guide/use-setup-guide-progress.ts',
      'src/renderer/src/components/sidebar/host-lifecycle/HostRemoveDialogSurface.tsx',
      'src/renderer/src/components/sidebar/workspace-actions/deletion/RemoveFolderDialog.tsx',
      'src/renderer/src/components/sidebar/workspace-board/surface/use-visible-workspace-kanban-worktree-ids.ts',
      'src/renderer/src/components/sidebar/workspace-status/presentation/use-workspace-board-statuses.ts',
      'src/renderer/src/components/sidebar/worktree-list/listing/use-empty-project-placeholders.ts',
      'src/renderer/src/components/sidebar/worktree-list/listing/use-sort-order.ts',
      'src/renderer/src/components/sidebar/worktree-list/listing/use-visible-worktrees.ts',
      'src/renderer/src/components/sidebar/worktree-list/rows/use-project-group-dialogs.ts',
      'src/renderer/src/components/skills/installation/SkillBundleInstallFlow.tsx',
      'src/renderer/src/components/skills/installation/SkillInstallDialog.tsx',
      'src/renderer/src/components/status-bar/workspace-storage/manager/use-workspace-space-manager-bindings.ts',
      'src/renderer/src/components/worktree-jump/state/use-worktree-jump-palette-store-state.ts',
      'src/renderer/src/hooks/composer-state/workspace-target/composer-target-store.ts'
    ])
  },
  {
    field: 'detectedWorktreesByRepo',
    pattern:
      /\buse[A-Z][A-Za-z0-9]*Store\(\s*\(\s*([A-Za-z_$][\w$]*)\s*\)\s*=>\s*\1\.detectedWorktreesByRepo\b\s*\)/,
    frozenLegacyFiles: new Set()
  }
]
export const HEADER = [
  '# Store selectors returning a whole fleet-keyed map, per file and field.',
  '# This is a RATCHET: counts may only go DOWN. Select a stable derived answer instead.',
  '# Prune after a fix: pnpm check:whole-hot-map-selector-ratchet --prune'
]

/** `file:field` -> number of selectors in that file returning the whole map. */
export function countWholeHotMapSelectors(diagnostics, root = process.cwd()) {
  const counts = new Map()
  for (const diagnostic of diagnostics) {
    const field = diagnostic.code === RULE ? FIELD.exec(diagnostic.message)?.[1] : undefined
    if (field) {
      const file = path.relative(root, path.resolve(root, diagnostic.filename))
      const key = `${file.split(path.sep).join('/')}:${field}`
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  return counts
}

/** Catches helper-wrapped fleet-map selectors (selectWorktreesByRepo / detectedWorktreesByRepo) that bypass AST field checks. */
export function collectIndirectWholeHotMapSelectorCounts(root = process.cwd()) {
  const counts = new Map()
  const rendererRoot = path.resolve(root, 'src/renderer/src')
  const files = globSync('**/*.{ts,tsx}', { cwd: rendererRoot })
  for (const rel of files) {
    if (/\.(?:test|spec|fixture)\.[cm]?tsx?$/.test(rel)) {
      continue
    }
    const absPath = path.join(rendererRoot, rel)
    const repoRel = path.relative(root, absPath).split(path.sep).join('/')
    const lines = readFileSync(absPath, 'utf8').split(/\r?\n/)
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      const prevLine = i > 0 ? lines[i - 1] : ''
      if (prevLine.includes('oxlint-disable-next-line app-store-performance/no-whole-hot-map-selector')) {
        continue
      }
      for (const rule of INDIRECT_STORE_SELECTOR_RULES) {
        if (rule.frozenLegacyFiles.has(repoRel)) {
          continue
        }
        if (rule.pattern.test(line)) {
          const key = `${repoRel}:${rule.field}`
          counts.set(key, (counts.get(key) ?? 0) + 1)
        }
      }
    }
  }
  return counts
}

export function collectWholeHotMapSelectorCounts(root = process.cwd()) {
  const resolvedRoot = path.resolve(root)
  const oxlint = resolveOxlintInvocation(resolvedRoot)
  // Warnings exit 0; a parse or plugin failure exits non-zero and throws here.
  const output = execFileSync(
    oxlint.command,
    [...oxlint.prefixArgs, '--config', CONFIG_PATH, '--format', 'json', 'src/renderer/src'],
    { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true }
  )
  const counts = countWholeHotMapSelectors(JSON.parse(output).diagnostics, resolvedRoot)
  for (const [key, count] of collectIndirectWholeHotMapSelectorCounts(resolvedRoot)) {
    counts.set(key, (counts.get(key) ?? 0) + count)
  }
  return counts
}

export function main(root = process.cwd(), arg = undefined) {
  return runCountRatchet(
    {
      name: 'whole-hot-map-selector',
      baselinePath: BASELINE_PATH,
      header: HEADER,
      collect: collectWholeHotMapSelectorCounts,
      unit: 'whole fleet-map selector(s)',
      fix: [
        'A selector that returns a whole fleet-keyed map re-renders its component whenever any',
        'entry changes, which is every status update at fleet scale. Select the derived answer',
        'for your own item with a stable result, or, when this consumer needs every entry, add',
        '`// oxlint-disable-next-line app-store-performance/no-whole-hot-map-selector -- <why>`.'
      ]
    },
    path.resolve(root),
    arg
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main(process.cwd(), process.argv[2]))
}
