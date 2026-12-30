// Every master of a deck gets a theme part of its own; PowerPoint calls a deck damaged when two share one.
import { THEME_CONTENT_TYPE } from './pelago-pptx-edit-slide-clone'
import { resolvePartTargetPath, type PptxPackage } from './pelago-pptx-edit-package'

const MASTER_PART_RE = /^ppt\/(?:slide|notes|handout)Masters\/[^/]+\.xml$/i

function themeRelOf(pkg: PptxPackage, partPath: string) {
  return pkg
    .readPartRels(partPath)
    .find((rel) => rel.targetMode !== 'External' && rel.type.toLowerCase().endsWith('/theme'))
}

/** Also mends decks an earlier Pelago wrote. Slide masters keep theirs; the others get a copy. */
export function giveMastersOwnThemes(pkg: PptxPackage): number {
  const masters = pkg
    .listParts()
    .filter((part) => MASTER_PART_RE.test(part))
    .sort((a, b) => Number(/slideMasters/i.test(b)) - Number(/slideMasters/i.test(a)))
  const taken = new Set<string>()
  let copied = 0
  for (const master of masters) {
    const rel = themeRelOf(pkg, master)
    const theme = rel ? resolvePartTargetPath(master, rel.target) : null
    if (!rel || !theme) {
      continue
    }
    if (!taken.has(theme.toLowerCase())) {
      taken.add(theme.toLowerCase())
      continue
    }
    const bytes = pkg.readBytes(theme)
    if (!bytes) {
      continue
    }
    const own = pkg.allocateNumberedPart('ppt/theme', 'theme', 'xml')
    pkg.writeBytes(own, new Uint8Array(bytes))
    pkg.ensureOverrideContentType(own, THEME_CONTENT_TYPE)
    for (const inner of pkg.readPartRels(theme)) {
      pkg.addPartRel(own, {
        id: inner.id,
        type: inner.type,
        target: inner.target,
        external: inner.targetMode === 'External'
      })
    }
    pkg.removePartRel(master, rel.id)
    pkg.addPartRel(master, { id: rel.id, type: rel.type, target: pkg.relativeTarget(master, own) })
    taken.add(own.toLowerCase())
    copied += 1
  }
  return copied
}
