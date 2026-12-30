import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { PNG } from 'pngjs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { executeDirectSandboxedTool } from '../pelago-direct/pelago-direct-tool-runner'
import { openOoxmlZipArchive } from '../pelago-grounding/pelago-ooxml-zip'
import {
  getRuntimeDesktopSurface,
  setRuntimeDesktopSurface,
  type DocxImagePrepareInput,
  type DocxImagePrepareResult
} from '../runtime/construction/runtime-desktop-surface'
import { readOfficeParts } from './office-test-package'
import { parseDocxImageAsset } from './pelago-docx-image-codec'
import {
  bitmapHasTransparency,
  computeUprightScaledSize,
  orientBitmapPixels,
  pngCanHaveTransparency,
  readJpegExifOrientation
} from './pelago-docx-image-transform'

const tempDirs: string[] = []

function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-docx-shrink-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  setRuntimeDesktopSurface(null)
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

/** Builds a valid PNG with optional padding and color type (2=RGB, 6=RGBA) + optional tRNS chunk. */
function makeSyntheticPng(options: {
  width: number
  height: number
  colorType?: 2 | 6
  extraTextBytes?: number
  withTrns?: boolean
}): Buffer {
  const { width, height, colorType = 2, extraTextBytes = 0, withTrns = false } = options
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.byteLength, 0)
    const tag = Buffer.from(type, 'ascii')
    const crcBuf = Buffer.alloc(4)
    crcBuf.writeUInt32BE(crc32(Buffer.concat([tag, data])) >>> 0, 0)
    return Buffer.concat([len, tag, data, crcBuf])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = colorType
  const bpp = colorType === 6 ? 4 : 3
  const raw = Buffer.alloc(2 * (1 + 2 * bpp))
  const chunks: Buffer[] = [
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr)
  ]
  if (withTrns) {
    chunks.push(chunk('tRNS', Buffer.from([0, 0, 0, 0, 0, 0])))
  }
  if (extraTextBytes > 0) {
    chunks.push(chunk('tEXt', Buffer.alloc(extraTextBytes, 0x61)))
  }
  chunks.push(chunk('IDAT', deflateSync(raw)))
  chunks.push(chunk('IEND', Buffer.alloc(0)))
  return Buffer.concat(chunks)
}

/** Builds a real decodable RGBA PNG via pngjs with optional alpha pixel and optional tEXt padding. */
function makeRealRgbaPng(
  width: number,
  height: number,
  alphaPixel: boolean,
  extraTextBytes = 0
): Buffer {
  const png = new PNG({ width, height })
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = 40
    png.data[i + 1] = 120
    png.data[i + 2] = 200
    png.data[i + 3] = 255
  }
  if (alphaPixel) {
    png.data[3] = 0
  }
  const encoded = PNG.sync.write(png)
  if (extraTextBytes <= 0) {
    return encoded
  }
  // Insert a tEXt chunk immediately before IEND (last 12 bytes).
  const payload = Buffer.alloc(extraTextBytes, 0x78)
  const len = Buffer.alloc(4)
  len.writeUInt32BE(payload.byteLength, 0)
  const tag = Buffer.from('tEXt', 'ascii')
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([tag, payload])) >>> 0, 0)
  return Buffer.concat([
    encoded.subarray(0, encoded.byteLength - 12),
    len,
    tag,
    payload,
    crcBuf,
    encoded.subarray(encoded.byteLength - 12)
  ])
}

/** Builds a minimal valid JPEG with optional EXIF orientation APP1 (II or MM), optional XMP APP1, and filler bytes. */
function makeJpeg(options: {
  width: number
  height: number
  orientation?: number
  bigEndianExif?: boolean
  xmpBeforeExif?: boolean
  fillerBytes?: number
}): Buffer {
  const {
    width,
    height,
    orientation,
    bigEndianExif = false,
    xmpBeforeExif = false,
    fillerBytes = 0
  } = options
  const parts: Buffer[] = [Buffer.from([0xff, 0xd8])]
  if (xmpBeforeExif) {
    const xmp = Buffer.from('http://ns.adobe.com/xap/1.0/\0<x/>', 'ascii')
    const seg = Buffer.alloc(4 + xmp.byteLength)
    seg[0] = 0xff
    seg[1] = 0xe1
    seg.writeUInt16BE(xmp.byteLength + 2, 2)
    xmp.copy(seg, 4)
    parts.push(seg)
  }
  if (orientation !== undefined) {
    const tiff = Buffer.alloc(26)
    const le = !bigEndianExif
    tiff[0] = le ? 0x49 : 0x4d
    tiff[1] = le ? 0x49 : 0x4d
    if (le) {
      tiff.writeUInt16LE(0x002a, 2)
      tiff.writeUInt32LE(8, 4)
      tiff.writeUInt16LE(1, 8)
      tiff.writeUInt16LE(0x0112, 10)
      tiff.writeUInt16LE(3, 12)
      tiff.writeUInt32LE(1, 14)
      tiff.writeUInt16LE(orientation, 18)
    } else {
      tiff.writeUInt16BE(0x002a, 2)
      tiff.writeUInt32BE(8, 4)
      tiff.writeUInt16BE(1, 8)
      tiff.writeUInt16BE(0x0112, 10)
      tiff.writeUInt16BE(3, 12)
      tiff.writeUInt32BE(1, 14)
      tiff.writeUInt16BE(orientation, 18)
    }
    const exifHeader = Buffer.from('Exif\0\0', 'ascii')
    const seg = Buffer.alloc(4 + exifHeader.byteLength + tiff.byteLength)
    seg[0] = 0xff
    seg[1] = 0xe1
    seg.writeUInt16BE(2 + exifHeader.byteLength + tiff.byteLength, 2)
    exifHeader.copy(seg, 4)
    tiff.copy(seg, 4 + exifHeader.byteLength)
    parts.push(seg)
  }
  // Optional COM filler segments to simulate multi-megabyte phone photos.
  let remaining = fillerBytes
  while (remaining > 0) {
    const chunkSize = Math.min(remaining, 60_000)
    const com = Buffer.alloc(4 + chunkSize, 0x55)
    com[0] = 0xff
    com[1] = 0xfe
    com.writeUInt16BE(chunkSize + 2, 2)
    parts.push(com)
    remaining -= chunkSize
  }
  const sof0 = Buffer.alloc(13)
  sof0[0] = 0xff
  sof0[1] = 0xc0
  sof0.writeUInt16BE(11, 2)
  sof0[4] = 8
  sof0.writeUInt16BE(height, 5)
  sof0.writeUInt16BE(width, 7)
  sof0[9] = 1
  sof0[10] = 1
  sof0[11] = 0x11
  sof0[12] = 0
  parts.push(sof0, Buffer.from([0xff, 0xd9]))
  return Buffer.concat(parts)
}

function installDesktopPreparer(
  prepareDocxImage: (input: DocxImagePrepareInput) => DocxImagePrepareResult | null
): void {
  setRuntimeDesktopSurface({
    ...getRuntimeDesktopSurface(),
    prepareDocxImage
  })
}

/** Realistic stub matching prepareElectronDocxImage contracts without requiring the Electron binary. */
function defaultSimulatedPreparer(input: DocxImagePrepareInput): DocxImagePrepareResult {
  const asset = parseDocxImageAsset(Buffer.from(input.bytes), 'img')
  const plan = computeUprightScaledSize(
    asset.widthPx,
    asset.heightPx,
    input.mime === 'image/jpeg' ? input.exifOrientation : 1,
    input.maxWidthPx
  )
  if (input.mime === 'image/png' && pngCanHaveTransparency(input.bytes)) {
    const decoded = PNG.sync.read(Buffer.from(input.bytes))
    if (bitmapHasTransparency(decoded.data)) {
      return {
        bytes: makeRealRgbaPng(
          Math.min(plan.targetUprightWidth, 64),
          Math.min(plan.targetUprightHeight, 64),
          true
        ),
        mime: 'image/png'
      }
    }
  }
  return {
    bytes: makeJpeg({ width: plan.targetUprightWidth, height: plan.targetUprightHeight }),
    mime: 'image/jpeg'
  }
}

function readZipBuffer(
  zip: ReturnType<typeof openOoxmlZipArchive>,
  entryPath: string
): Buffer {
  const bytes = zip.readEntryBytes(entryPath)
  if (!bytes) {
    throw new Error(`Missing ZIP entry ${entryPath}`)
  }
  return Buffer.from(bytes)
}

describe('EXIF orientation parsing and bitmap transforms', () => {
  it('reads EXIF orientation 1..8 across little-endian, big-endian, XMP-prefixed, and malformed JPEGs', () => {
    for (let orientation = 1; orientation <= 8; orientation += 1) {
      expect(readJpegExifOrientation(makeJpeg({ width: 100, height: 80, orientation }))).toBe(
        orientation
      )
      expect(
        readJpegExifOrientation(
          makeJpeg({ width: 100, height: 80, orientation, bigEndianExif: true, xmpBeforeExif: true })
        )
      ).toBe(orientation)
    }
    expect(readJpegExifOrientation(makeJpeg({ width: 100, height: 80 }))).toBe(1)
    expect(readJpegExifOrientation(makeJpeg({ width: 100, height: 80, orientation: 99 }))).toBe(1)
    expect(readJpegExifOrientation(Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x04]))).toBe(1)
    expect(readJpegExifOrientation(Buffer.from('not a jpeg'))).toBe(1)
  })

  it('orients a 3x2 pixel bitmap accurately for all 8 EXIF orientations', () => {
    // 3x2 source grid labeled by R channel:
    // row 0: [1, 2, 3]
    // row 1: [4, 5, 6]
    const src = Buffer.alloc(3 * 2 * 4)
    for (let i = 0; i < 6; i += 1) {
      src[i * 4] = i + 1
      src[i * 4 + 3] = 255
    }
    const labels = (buf: Buffer, w: number, h: number): number[][] =>
      Array.from({ length: h }, (_, y) =>
        Array.from({ length: w }, (_, x) => buf[(y * w + x) * 4]!)
      )

    const cases: [number, number, number, number[][]][] = [
      [1, 3, 2, [[1, 2, 3], [4, 5, 6]]],
      [2, 3, 2, [[3, 2, 1], [6, 5, 4]]],
      [3, 3, 2, [[6, 5, 4], [3, 2, 1]]],
      [4, 3, 2, [[4, 5, 6], [1, 2, 3]]],
      [5, 2, 3, [[1, 4], [2, 5], [3, 6]]],
      [6, 2, 3, [[4, 1], [5, 2], [6, 3]]],
      [7, 2, 3, [[6, 3], [5, 2], [4, 1]]],
      [8, 2, 3, [[3, 6], [2, 5], [1, 4]]]
    ]
    for (const [orientation, expW, expH, expected] of cases) {
      const out = orientBitmapPixels(src, 3, 2, orientation)
      expect([orientation, out.width, out.height, labels(out.bitmap, out.width, out.height)]).toEqual([
        orientation,
        expW,
        expH,
        expected
      ])
    }
  })

  it('distinguishes opaque RGB PNGs, tRNS PNGs, and alpha RGBA bitmaps', () => {
    expect(pngCanHaveTransparency(makeSyntheticPng({ width: 10, height: 10, colorType: 2 }))).toBe(false)
    expect(
      pngCanHaveTransparency(makeSyntheticPng({ width: 10, height: 10, colorType: 2, withTrns: true }))
    ).toBe(true)
    expect(pngCanHaveTransparency(makeSyntheticPng({ width: 10, height: 10, colorType: 6 }))).toBe(true)
    expect(bitmapHasTransparency(Buffer.from([10, 20, 30, 255, 40, 50, 60, 255]))).toBe(false)
    expect(bitmapHasTransparency(Buffer.from([10, 20, 30, 255, 40, 50, 60, 128]))).toBe(true)
  })
})

describe('Word (.docx) automatic big-image shrinking', () => {
  it('shrinks multiple large phone photos to fit under 9 MB, reports the count, and leaves original files untouched', async () => {
    const home = makeDir()
    const spy = vi.fn(defaultSimulatedPreparer)
    installDesktopPreparer(spy)

    // Three 4.5 MB 4000x3000 photos total 13.5 MB raw (> 9 MB) — must fit after shrinking.
    const rawPhoto = makeJpeg({ width: 4000, height: 3000, fillerBytes: 4_500_000 })
    const paths = ['p1.jpg', 'p2.jpg', 'p3.jpg']
    for (const name of paths) {
      writeFileSync(join(home, name), rawPhoto)
    }

    const md = [
      '# 门店巡检照片',
      '![门店一](p1.jpg)',
      '![门店二](p2.jpg)',
      '![门店三](p3.jpg)',
      '![门店一重复](p1.jpg)'
    ].join('\n\n')
    const out = await executeDirectSandboxedTool(
      'create_document',
      { path: 'photos.docx', markdown: md },
      { launchDirectory: home, sessionId: 'docx-shrink-photos', actsForOwner: true }
    )

    expect(out.isError).toBe(false)
    expect(out.text).toContain('Shrunk 3 large images')
    expect(spy).toHaveBeenCalledTimes(3)
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({ maxWidthPx: 2000, jpegQuality: 85, exifOrientation: 1 })
    )

    const docxBytes = readFileSync(join(home, 'photos.docx'))
    const zip = openOoxmlZipArchive(docxBytes, 'photos.docx')
    const media = zip.listEntries().filter((entry) => entry.startsWith('word/media/'))
    expect(media).toHaveLength(3)
    for (const entry of media) {
      const embedded = readZipBuffer(zip, entry)
      const parsed = parseDocxImageAsset(embedded, entry)
      expect(parsed.mime).toBe('image/jpeg')
      expect(parsed.widthPx).toBe(2000)
      expect(parsed.heightPx).toBe(1500)
      expect(embedded.byteLength).toBeLessThan(100_000)
    }

    // Original photo files on disk must not be modified.
    for (const name of paths) {
      expect(readFileSync(join(home, name)).equals(rawPhoto)).toBe(true)
    }
  })

  it('embeds small upright images byte-for-byte without invoking the shrinker', async () => {
    const home = makeDir()
    const spy = vi.fn(defaultSimulatedPreparer)
    installDesktopPreparer(spy)

    const smallPng = makeRealRgbaPng(120, 80, false)
    const smallJpg = makeJpeg({ width: 800, height: 600, orientation: 1 })
    writeFileSync(join(home, 'small.png'), smallPng)
    writeFileSync(join(home, 'small.jpg'), smallJpg)

    const out = await executeDirectSandboxedTool(
      'create_document',
      { path: 'small.docx', markdown: '![a](small.png)\n\n![b](small.jpg)' },
      { launchDirectory: home, sessionId: 'docx-shrink-small', actsForOwner: true }
    )

    expect(out.isError).toBe(false)
    expect(out.text).not.toContain('Shrunk')
    expect(spy).not.toHaveBeenCalled()

    const zip = openOoxmlZipArchive(readFileSync(join(home, 'small.docx')), 'small.docx')
    expect(readZipBuffer(zip, 'word/media/image1.png').equals(smallPng)).toBe(true)
    expect(readZipBuffer(zip, 'word/media/image2.jpeg').equals(smallJpg)).toBe(true)
  })

  it('keeps transparent PNGs as PNG while re-encoding large opaque RGBA PNGs as JPEG', async () => {
    const home = makeDir()
    installDesktopPreparer(defaultSimulatedPreparer)

    // Both exceed 1 MB via metadata padding; one has real transparency and one is fully opaque.
    const transparentPng = makeRealRgbaPng(32, 24, true, 1_200_000)
    const opaqueRgbaPng = makeRealRgbaPng(32, 24, false, 1_200_000)
    writeFileSync(join(home, 'logo-alpha.png'), transparentPng)
    writeFileSync(join(home, 'screenshot-opaque.png'), opaqueRgbaPng)

    const out = await executeDirectSandboxedTool(
      'create_document',
      { path: 'pngs.docx', markdown: '![Logo](logo-alpha.png)\n\n![Screen](screenshot-opaque.png)' },
      { launchDirectory: home, sessionId: 'docx-shrink-png', actsForOwner: true }
    )

    expect(out.isError).toBe(false)
    expect(out.text).toContain('Shrunk 2 large images')

    const zip = openOoxmlZipArchive(readFileSync(join(home, 'pngs.docx')), 'pngs.docx')
    const media = zip.listEntries().filter((entry) => entry.startsWith('word/media/')).toSorted()
    expect(media).toEqual(['word/media/image1.png', 'word/media/image2.jpeg'])
    const embeddedAlpha = PNG.sync.read(readZipBuffer(zip, 'word/media/image1.png'))
    expect(bitmapHasTransparency(embeddedAlpha.data)).toBe(true)
    expect(parseDocxImageAsset(readZipBuffer(zip, 'word/media/image2.jpeg'), 'screen').mime).toBe(
      'image/jpeg'
    )
  })

  it('keeps the original bytes when re-encoding an unresized transparent PNG does not shrink it', async () => {
    const home = makeDir()
    const original = makeRealRgbaPng(40, 40, true, 1_100_000)
    // Simulate a re-encode that comes back slightly larger than the already-optimized original.
    installDesktopPreparer(() => ({
      bytes: makeRealRgbaPng(40, 40, true, 1_300_000),
      mime: 'image/png'
    }))
    writeFileSync(join(home, 'crushed-alpha.png'), original)

    const out = await executeDirectSandboxedTool(
      'create_document',
      { path: 'no-bloat.docx', markdown: '![Alpha](crushed-alpha.png)' },
      { launchDirectory: home, sessionId: 'docx-shrink-nobloat', actsForOwner: true }
    )
    expect(out.isError).toBe(false)
    expect(out.text).not.toContain('Shrunk')
    const zip = openOoxmlZipArchive(readFileSync(join(home, 'no-bloat.docx')), 'no-bloat.docx')
    expect(readZipBuffer(zip, 'word/media/image1.png').equals(original)).toBe(true)
  })

  it('uprights EXIF-oriented JPEGs (both large and small) and writes portrait extents', async () => {
    const home = makeDir()
    const spy = vi.fn(defaultSimulatedPreparer)
    installDesktopPreparer(spy)

    // Raw 4000x3000 with EXIF orientation 6 (90° CW) -> upright 3000x4000 -> shrunk 2000x2667 (portrait).
    const bigPortrait = makeJpeg({
      width: 4000,
      height: 3000,
      orientation: 6,
      fillerBytes: 2_000_000
    })
    // Raw 400x200 with EXIF orientation 6 -> upright 200x400 (small, not counted as shrunk).
    const smallPortrait = makeJpeg({ width: 400, height: 200, orientation: 6 })
    writeFileSync(join(home, 'big-rot.jpg'), bigPortrait)
    writeFileSync(join(home, 'small-rot.jpg'), smallPortrait)

    const out = await executeDirectSandboxedTool(
      'create_document',
      { path: 'oriented.docx', markdown: '![Big](big-rot.jpg)\n\n![Small](small-rot.jpg)' },
      { launchDirectory: home, sessionId: 'docx-shrink-exif', actsForOwner: true }
    )

    expect(out.isError).toBe(false)
    // Only the large oriented image counts as shrunk.
    expect(out.text).toContain('Shrunk 1 large image')
    expect(spy).toHaveBeenCalledTimes(2)
    expect(spy.mock.calls[0]![0].exifOrientation).toBe(6)
    expect(spy.mock.calls[1]![0].exifOrientation).toBe(6)

    const docxBytes = readFileSync(join(home, 'oriented.docx'))
    const zip = openOoxmlZipArchive(docxBytes, 'oriented.docx')
    const bigEmbedded = parseDocxImageAsset(readZipBuffer(zip, 'word/media/image1.jpeg'), 'big')
    const smallEmbedded = parseDocxImageAsset(readZipBuffer(zip, 'word/media/image2.jpeg'), 'small')
    expect([bigEmbedded.widthPx, bigEmbedded.heightPx]).toEqual([2000, 2667])
    expect([smallEmbedded.widthPx, smallEmbedded.heightPx]).toEqual([200, 400])

    const docXml = readOfficeParts(docxBytes)('word/document.xml')
    const extents = [...docXml.matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"\/>/g)].map((m) => [
      Number(m[1]),
      Number(m[2])
    ])
    expect(extents).toHaveLength(2)
    expect(extents[0]![0]).toBeLessThan(extents[0]![1]!)
    expect(extents[1]![0]).toBeLessThan(extents[1]![1]!)
  })

  it('keeps existing byte-for-byte behavior when no desktop capability is injected (headless orcad/CLI)', async () => {
    setRuntimeDesktopSurface(null)
    const home = makeDir()
    const widePng = makeSyntheticPng({ width: 2600, height: 1000, extraTextBytes: 1_500_000 })
    writeFileSync(join(home, 'wide.png'), widePng)

    const ok = await executeDirectSandboxedTool(
      'create_document',
      { path: 'headless.docx', markdown: '![Wide](wide.png)' },
      { launchDirectory: home, sessionId: 'docx-headless-ok', actsForOwner: true }
    )
    expect(ok.isError).toBe(false)
    expect(ok.text).not.toContain('Shrunk')
    const zip = openOoxmlZipArchive(readFileSync(join(home, 'headless.docx')), 'headless.docx')
    expect(readZipBuffer(zip, 'word/media/image1.png').equals(widePng)).toBe(true)

    // Without desktop shrinking, > 8 MB raw image fails immediately with the 8 MB per-image error.
    writeFileSync(
      join(home, 'too-big.png'),
      makeSyntheticPng({ width: 100, height: 100, extraTextBytes: 8 * 1024 * 1024 + 4_096 })
    )
    const tooBig = await executeDirectSandboxedTool(
      'create_document',
      { path: 'fail.docx', markdown: '![Huge](too-big.png)' },
      { launchDirectory: home, sessionId: 'docx-headless-big', actsForOwner: true }
    )
    expect(tooBig.isError).toBe(true)
    expect(tooBig.text).toContain('too-big.png')
    expect(tooBig.text).toMatch(/8 MB per-image limit/i)
    expect(existsSync(join(home, 'fail.docx'))).toBe(false)
  })

  it('reports clearly which images still exceed per-image or total 9 MB limits after shrinking', async () => {
    const home = makeDir()
    // Simulate images that still stay large after shrinking (e.g. complex full-detail transparent PNGs).
    installDesktopPreparer((input) => {
      const asset = parseDocxImageAsset(Buffer.from(input.bytes), 'img')
      if (asset.widthPx === 3000) {
        return {
          bytes: makeSyntheticPng({ width: 2000, height: 2000, extraTextBytes: 8_600_000 }),
          mime: 'image/png'
        }
      }
      return {
        bytes: makeSyntheticPng({ width: 2000, height: 1500, extraTextBytes: 3_600_000 }),
        mime: 'image/png'
      }
    })

    writeFileSync(join(home, 'still-huge.png'), makeSyntheticPng({ width: 3000, height: 3000, extraTextBytes: 9_000_000 }))
    writeFileSync(join(home, 'map-1.png'), makeSyntheticPng({ width: 2400, height: 1800, extraTextBytes: 5_000_000 }))
    writeFileSync(join(home, 'map-2.png'), makeSyntheticPng({ width: 2400, height: 1800, extraTextBytes: 5_000_000 }))
    writeFileSync(join(home, 'map-3.png'), makeSyntheticPng({ width: 2400, height: 1800, extraTextBytes: 5_000_000 }))

    const singleFail = await executeDirectSandboxedTool(
      'create_document',
      { path: 'single-over.docx', markdown: '![Huge](still-huge.png)' },
      { launchDirectory: home, sessionId: 'docx-over-single', actsForOwner: true }
    )
    expect(singleFail.isError).toBe(true)
    expect(singleFail.text).toContain('still-huge.png')
    expect(singleFail.text).toContain('even after shrinking')
    expect(singleFail.text).toMatch(/8 MB per-image limit/i)
    expect(existsSync(join(home, 'single-over.docx'))).toBe(false)

    const totalFail = await executeDirectSandboxedTool(
      'create_document',
      { path: 'total-over.docx', markdown: '![1](map-1.png)\n\n![2](map-2.png)\n\n![3](map-3.png)' },
      { launchDirectory: home, sessionId: 'docx-over-total', actsForOwner: true }
    )
    expect(totalFail.isError).toBe(true)
    expect(totalFail.text).toMatch(/9 MB total image limit/i)
    expect(totalFail.text).toContain('after shrinking')
    expect(totalFail.text).toContain('map-1.png')
    expect(totalFail.text).toContain('map-2.png')
    expect(totalFail.text).toContain('map-3.png')
    expect(existsSync(join(home, 'total-over.docx'))).toBe(false)
  })
})
