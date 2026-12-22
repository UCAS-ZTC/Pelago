// Pure pdfjs-free asset path resolver for cmaps, standard_fonts, wasm, and offscreen pdfjs runtime.
import { access } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export type PdfJsAssetPaths = {
  cMapUrl?: string
  standardFontDataUrl?: string
}

let cachedAssetPathsPromise: Promise<PdfJsAssetPaths> | null = null

const toSlashDir = (dir: string): string => `${dir.replace(/\\/g, '/').replace(/\/?$/, '/')}`

function expandUnpackedVariants(dir: string): string[] {
  const out = [dir]
  const replaced = dir.replace(/app\.asar(?=[\\/]|$)/i, 'app.asar.unpacked')
  if (replaced !== dir) {
    out.unshift(replaced)
  }
  return out
}

export function buildPdfJsAssetCandidateRoots(options?: {
  pkgDir?: string | null
  moduleUrl?: string
  resourcesPath?: string | null
  cwd?: string
}): string[] {
  const roots: string[] = []
  const add = (dir: string | null | undefined) => {
    if (!dir) { return }
    for (const candidate of expandUnpackedVariants(dir)) {
      if (!roots.includes(candidate)) { roots.push(candidate) }
    }
  }
  add(options?.pkgDir)
  const moduleUrl = options?.moduleUrl ?? import.meta.url
  try {
    const hereDir = dirname(fileURLToPath(moduleUrl))
    add(resolve(hereDir, '../renderer'))
    add(resolve(hereDir, '../../renderer'))
    add(resolve(hereDir, '../../../renderer'))
  } catch { /* ignore non-file URLs */ }
  const resourcesPath =
    options?.resourcesPath !== undefined
      ? options.resourcesPath
      : (Reflect.get(process, 'resourcesPath') as string | undefined)
  if (typeof resourcesPath === 'string' && resourcesPath.trim()) {
    add(join(resourcesPath, 'app.asar.unpacked', 'out', 'renderer'))
    add(join(resourcesPath, 'app', 'out', 'renderer'))
    add(join(resourcesPath, 'out', 'renderer'))
  }
  const cwd = options?.cwd ?? process.cwd()
  if (cwd) { add(join(cwd, 'out', 'renderer')) }
  return roots
}

export async function resolvePdfJsAssetPathsFromRoots(
  candidateRoots: readonly string[],
  existsDir: (dir: string) => Promise<boolean> = (dir) => access(dir).then(() => true, () => false)
): Promise<PdfJsAssetPaths> {
  let cMapUrl: string | undefined
  let standardFontDataUrl: string | undefined
  for (const root of candidateRoots) {
    if (!cMapUrl) {
      const cmapsDir = join(root, 'cmaps')
      if (await existsDir(cmapsDir)) { cMapUrl = toSlashDir(cmapsDir) }
    }
    if (!standardFontDataUrl) {
      const fontsDir = join(root, 'standard_fonts')
      if (await existsDir(fontsDir)) { standardFontDataUrl = toSlashDir(fontsDir) }
    }
    if (cMapUrl && standardFontDataUrl) { break }
  }
  return {
    ...(cMapUrl ? { cMapUrl } : {}),
    ...(standardFontDataUrl ? { standardFontDataUrl } : {})
  }
}

export async function resolvePdfJsAssetPaths(): Promise<PdfJsAssetPaths> {
  if (cachedAssetPathsPromise) {
    return cachedAssetPathsPromise
  }
  cachedAssetPathsPromise = (async () => {
    let pkgDir: string | null = null
    try {
      const req = createRequire(import.meta.url)
      pkgDir = dirname(req.resolve('pdfjs-dist/package.json'))
    } catch {
      pkgDir = null
    }
    const candidates = buildPdfJsAssetCandidateRoots({ pkgDir })
    return resolvePdfJsAssetPathsFromRoots(candidates)
  })()
  return cachedAssetPathsPromise
}
