// Comprehensive tests for Pelago Direct `read_file` picture support, resizing, vision gate, security, and context caps.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { PNG } from 'pngjs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PELAGO_EMPLOYEE_TOOL_COMMAND_SPECS } from '../../cli/specs/pelago-employee-tools'
import type { ModelFabricIrMessage, ModelFabricIrRequest } from '../model-fabric/model-fabric-ir-types'
import { parseDocxImageAsset } from '../pelago-office-files/pelago-docx-image-codec'
import {
  bitmapHasTransparency,
  computeUprightScaledSize,
  pngCanHaveTransparency
} from '../pelago-office-files/pelago-docx-image-transform'
import {
  getRuntimeDesktopSurface,
  setRuntimeDesktopSurface,
  type DocxImagePrepareInput,
  type DocxImagePrepareResult
} from '../runtime/construction/runtime-desktop-surface'
import { buildCompactIrTool } from './pelago-direct-compact-tool-catalog'
import { estimateIrMessageTokens } from './pelago-direct-context-budget'
import { compactLiveTurnMessages } from './pelago-direct-context-compaction'
import { MAX_DIRECT_IMAGE_BYTES } from './pelago-direct-image-decode'
import { parseDirectImageMetadata } from './pelago-direct-image-metadata'
import { replayJournalToIrMessagesWithMeta } from './pelago-direct-journal-replay'
import { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import { execDirectReadFile } from './pelago-direct-read-doc'
import { PELAGO_DIRECT_TOOLS } from './pelago-direct-tool-definitions'
import { executeDirectSandboxedTool } from './pelago-direct-tool-runner'
import { MAX_LIVE_TURN_TOOL_IMAGES } from './pelago-direct-turn-images'
import { runPelagoDirectTurnLoop } from './pelago-direct-turn-loop'
import { applyEmergencyOverflowCompaction } from './pelago-direct-turn-recovery'
import {
  registerSessionWorkspaceBridge,
  unregisterSessionWorkspaceBridge,
  type DirectWorkspaceBridge
} from './workspace-bridge/direct-workspace-bridge'

const tempDirs: string[] = []
const bridgeSessions: string[] = []

function makeDir(prefix = 'pelago-read-img-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  setRuntimeDesktopSurface(null)
  while (bridgeSessions.length > 0) {
    unregisterSessionWorkspaceBridge(bridgeSessions.pop()!)
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makeRealPng(width: number, height: number, alphaPixel = false, extraTextBytes = 0): Buffer {
  const png = new PNG({ width, height })
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = 30
    png.data[i + 1] = 140
    png.data[i + 2] = 210
    png.data[i + 3] = 255
  }
  if (alphaPixel) {
    png.data[3] = 0
  }
  const encoded = PNG.sync.write(png)
  if (extraTextBytes <= 0) {
    return encoded
  }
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

function makeSyntheticPng(width: number, height: number, extraTextBytes = 0): Buffer {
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
  ihdr[9] = 2
  const chunks: Buffer[] = [
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr)
  ]
  if (extraTextBytes > 0) {
    chunks.push(chunk('tEXt', Buffer.alloc(extraTextBytes, 0x61)))
  }
  chunks.push(chunk('IDAT', deflateSync(Buffer.alloc(16))), chunk('IEND', Buffer.alloc(0)))
  return Buffer.concat(chunks)
}

function makeJpeg(options: {
  width: number
  height: number
  orientation?: number
  bigEndianExif?: boolean
  xmpBeforeExif?: boolean
  fillerBytes?: number
}): Buffer {
  const { width, height, orientation, bigEndianExif = false, xmpBeforeExif = false, fillerBytes = 0 } = options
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

function makeGif(width: number, height: number, frames = 1): Buffer {
  const header = Buffer.alloc(13)
  header.write('GIF89a', 0, 'ascii')
  header.writeUInt16LE(width, 6)
  header.writeUInt16LE(height, 8)
  header[10] = 0x80 // 2-entry global color table
  const gct = Buffer.from([0, 0, 0, 255, 255, 255])
  const oneFrame = Buffer.from([
    0x2c, 0, 0, 0, 0, width & 0xff, (width >> 8) & 0xff, height & 0xff, (height >> 8) & 0xff, 0,
    0x02, 0x02, 0x4c, 0x01, 0x00
  ])
  const parts: Buffer[] = [header, gct]
  for (let i = 0; i < frames; i += 1) {
    parts.push(oneFrame)
  }
  parts.push(Buffer.from([0x3b]))
  return Buffer.concat(parts)
}

function makeWebp(kind: 'VP8 ' | 'VP8L' | 'VP8X', width: number, height: number, animated = false): Buffer {
  let payload: Buffer
  if (kind === 'VP8 ') {
    payload = Buffer.alloc(10)
    payload[0] = 0x00
    payload[3] = 0x9d
    payload[4] = 0x01
    payload[5] = 0x2a
    payload.writeUInt16LE(width & 0x3fff, 6)
    payload.writeUInt16LE(height & 0x3fff, 8)
  } else if (kind === 'VP8L') {
    payload = Buffer.alloc(6)
    payload[0] = 0x2f
    const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14)
    payload.writeUInt32LE(bits >>> 0, 1)
  } else {
    payload = Buffer.alloc(10)
    payload[0] = animated ? 0x02 : 0x00
    const wm1 = width - 1
    const hm1 = height - 1
    payload[4] = wm1 & 0xff
    payload[5] = (wm1 >> 8) & 0xff
    payload[6] = (wm1 >> 16) & 0xff
    payload[7] = hm1 & 0xff
    payload[8] = (hm1 >> 8) & 0xff
    payload[9] = (hm1 >> 16) & 0xff
  }
  const chunk = Buffer.alloc(8 + payload.byteLength)
  chunk.write(kind, 0, 'ascii')
  chunk.writeUInt32LE(payload.byteLength, 4)
  payload.copy(chunk, 8)
  const riff = Buffer.alloc(12 + chunk.byteLength)
  riff.write('RIFF', 0, 'ascii')
  riff.writeUInt32LE(4 + chunk.byteLength, 4)
  riff.write('WEBP', 8, 'ascii')
  chunk.copy(riff, 12)
  return riff
}

function installDesktopPreparer(
  prepareDocxImage: (input: DocxImagePrepareInput) => DocxImagePrepareResult | null
): void {
  setRuntimeDesktopSurface({
    ...getRuntimeDesktopSurface(),
    prepareDocxImage
  })
}

function simulatedDesktopPreparer(input: DocxImagePrepareInput): DocxImagePrepareResult {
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
        bytes: makeRealPng(Math.min(plan.targetUprightWidth, 64), Math.min(plan.targetUprightHeight, 64), true),
        mime: 'image/png'
      }
    }
  }
  return {
    bytes: makeJpeg({ width: plan.targetUprightWidth, height: plan.targetUprightHeight }),
    mime: 'image/jpeg'
  }
}

describe('Pelago Direct read_file picture reading, EXIF orientation, formats, and error handling', () => {
  it('reads real small PNG, JPG, GIF, and WebP files with accurate dimensions and inline image payloads', async () => {
    const dir = makeDir()
    const pngBytes = makeRealPng(320, 180)
    const jpgBytes = makeJpeg({ width: 640, height: 480, orientation: 1 })
    const gifStatic = makeGif(120, 90, 1)
    const gifAnim = makeGif(240, 160, 3)
    const webpLossy = makeWebp('VP8 ', 400, 300)
    const webpLossless = makeWebp('VP8L', 512, 256)
    const webpAnim = makeWebp('VP8X', 640, 360, true)

    writeFileSync(join(dir, 'small.png'), pngBytes)
    writeFileSync(join(dir, 'small.jpg'), jpgBytes)
    writeFileSync(join(dir, 'icon.gif'), gifStatic)
    writeFileSync(join(dir, 'demo.gif'), gifAnim)
    writeFileSync(join(dir, 'lossy.webp'), webpLossy)
    writeFileSync(join(dir, 'lossless.webp'), webpLossless)
    writeFileSync(join(dir, 'clip.webp'), webpAnim)

    const ctx = { launchDirectory: dir, sessionId: 'img-formats', supportsVision: true }

    const pngOut = await execDirectReadFile({ path: 'small.png' }, ctx)
    expect(pngOut.isError).toBe(false)
    expect(pngOut.text).toMatch(/^Picture small\.png: PNG, 320 x 180 pixels, \d+(?:\.\d)? (?:B|KB)\.$/)
    expect(pngOut.images).toEqual([
      { kind: 'image', mediaType: 'image/png', data: pngBytes.toString('base64') }
    ])

    const jpgOut = await execDirectReadFile({ path: 'small.jpg' }, ctx)
    expect(jpgOut.isError).toBe(false)
    expect(jpgOut.text).toContain('Picture small.jpg: JPG, 640 x 480 pixels,')
    expect(jpgOut.images?.[0]?.mediaType).toBe('image/jpeg')

    const staticGifOut = await execDirectReadFile({ path: 'icon.gif' }, ctx)
    expect(staticGifOut.isError).toBe(false)
    expect(staticGifOut.text).toContain('Picture icon.gif: GIF, 120 x 90 pixels,')
    expect(staticGifOut.text).not.toContain('animated')
    expect(staticGifOut.images?.[0]?.mediaType).toBe('image/gif')

    const animGifOut = await execDirectReadFile({ path: 'demo.gif' }, ctx)
    expect(animGifOut.isError).toBe(false)
    expect(animGifOut.text).toContain('Picture demo.gif: animated GIF, 240 x 160 pixels,')
    expect(animGifOut.text).toMatch(/Original animation attached.*first frame/i)
    expect(animGifOut.images?.[0]?.mediaType).toBe('image/gif')

    const vp8Out = await execDirectReadFile({ path: 'lossy.webp' }, ctx)
    expect(vp8Out.text).toContain('Picture lossy.webp: WebP, 400 x 300 pixels,')
    expect(vp8Out.images?.[0]?.mediaType).toBe('image/webp')

    const vp8lOut = await execDirectReadFile({ path: 'lossless.webp' }, ctx)
    expect(vp8lOut.text).toContain('Picture lossless.webp: WebP, 512 x 256 pixels,')
    expect(vp8lOut.images?.[0]?.mediaType).toBe('image/webp')

    const animWebpOut = await execDirectReadFile({ path: 'clip.webp' }, ctx)
    expect(animWebpOut.text).toContain('Picture clip.webp: animated WebP, 640 x 360 pixels,')
    expect(animWebpOut.text).toMatch(/Original animation attached.*first frame/i)
    expect(animWebpOut.images?.[0]?.mediaType).toBe('image/webp')
  })

  it('detects pictures strictly by magic header even when the file extension disagrees or is missing', async () => {
    const dir = makeDir()
    const realPng = makeRealPng(111, 77)
    const realJpg = makeJpeg({ width: 222, height: 111 })
    const realWebp = makeWebp('VP8L', 333, 222)
    writeFileSync(join(dir, 'actually-png.jpg'), realPng)
    writeFileSync(join(dir, 'actually-jpg.png'), realJpg)
    writeFileSync(join(dir, 'mystery-file'), realWebp)

    const ctx = { launchDirectory: dir, sessionId: 'img-mismatch', supportsVision: true }

    const pngAsJpg = await execDirectReadFile({ path: 'actually-png.jpg' }, ctx)
    expect(pngAsJpg.isError).toBe(false)
    expect(pngAsJpg.text).toContain('Picture actually-png.jpg: PNG, 111 x 77 pixels,')
    expect(pngAsJpg.images?.[0]?.mediaType).toBe('image/png')

    const jpgAsPng = await execDirectReadFile({ path: 'actually-jpg.png' }, ctx)
    expect(jpgAsPng.isError).toBe(false)
    expect(jpgAsPng.text).toContain('Picture actually-jpg.png: JPG, 222 x 111 pixels,')
    expect(jpgAsPng.images?.[0]?.mediaType).toBe('image/jpeg')

    const noExt = await execDirectReadFile({ path: 'mystery-file' }, ctx)
    expect(noExt.isError).toBe(false)
    expect(noExt.text).toContain('Picture mystery-file: WebP, 333 x 222 pixels,')
    expect(noExt.images?.[0]?.mediaType).toBe('image/webp')
  })

  it('reports EXIF-oriented JPEGs with upright dimensions, shrinks large desktop photos to ~1600px long edge, preserves alpha PNGs, and never alters originals', async () => {
    const dir = makeDir()
    const spy = vi.fn(simulatedDesktopPreparer)
    installDesktopPreparer(spy)

    // 7.0 MB phone photo stored sideways (raw 4032 x 3024, EXIF 6 -> upright 3024 x 4032).
    const fillerFor7Mb = 7 * 1024 * 1024 - 120
    const phonePhoto = makeJpeg({
      width: 4032,
      height: 3024,
      orientation: 6,
      bigEndianExif: true,
      xmpBeforeExif: true,
      fillerBytes: fillerFor7Mb
    })
    const upsideDown = makeJpeg({ width: 800, height: 600, orientation: 3 })
    const flipped = makeJpeg({ width: 800, height: 600, orientation: 2 })
    const bigAlphaPng = makeRealPng(64, 48, true, 5_300_000)
    writeFileSync(join(dir, '店门口照片.jpg'), phonePhoto)
    writeFileSync(join(dir, 'upside.jpg'), upsideDown)
    writeFileSync(join(dir, 'flipped.jpg'), flipped)
    writeFileSync(join(dir, 'logo-alpha.png'), bigAlphaPng)

    const ctx = { launchDirectory: dir, sessionId: 'img-desktop-shrink', supportsVision: true }

    const photoOut = await execDirectReadFile({ path: '店门口照片.jpg' }, ctx)
    expect(photoOut.isError).toBe(false)
    expect(photoOut.text).toBe(
      'Picture 店门口照片.jpg: JPG, 3024 x 4032 pixels as you see it (stored on its side), 7.0 MB.'
    )
    // Long edge 4032 -> 1600 requires upright maxWidthPx = round(3024 * 1600 / 4032) = 1200.
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({ mime: 'image/jpeg', maxWidthPx: 1200, exifOrientation: 6 })
    )
    expect(photoOut.images).toHaveLength(1)
    const sentMeta = parseDirectImageMetadata(Buffer.from(photoOut.images![0]!.data!, 'base64'))
    expect(sentMeta).toMatchObject({ mime: 'image/jpeg', width: 1200, height: 1600 })
    // Original file on disk must be byte-for-byte untouched.
    expect(readFileSync(join(dir, '店门口照片.jpg')).equals(phonePhoto)).toBe(true)

    const upOut = await execDirectReadFile({ path: 'upside.jpg' }, ctx)
    expect(upOut.text).toContain('800 x 600 pixels as you see it (stored upside down)')

    const flipOut = await execDirectReadFile({ path: 'flipped.jpg' }, ctx)
    expect(flipOut.text).toContain('800 x 600 pixels as you see it (stored flipped)')

    const alphaOut = await execDirectReadFile({ path: 'logo-alpha.png' }, ctx)
    expect(alphaOut.isError).toBe(false)
    expect(alphaOut.text).toContain('Picture logo-alpha.png: PNG, 64 x 48 pixels,')
    expect(alphaOut.images?.[0]?.mediaType).toBe('image/png')
    expect(bitmapHasTransparency(PNG.sync.read(Buffer.from(alphaOut.images![0]!.data!, 'base64')).data)).toBe(true)
  })

  it('handles headless mode, still-oversized desktop images, and >100MP decompression bombs cleanly', async () => {
    setRuntimeDesktopSurface(null)
    const dir = makeDir()
    const smallJpg = makeJpeg({ width: 800, height: 600 })
    const bigHeadlessJpg = makeJpeg({
      width: 4032,
      height: 3024,
      orientation: 6,
      fillerBytes: 6 * 1024 * 1024
    })
    const giantDimensionsPng = makeSyntheticPng(12_000, 12_000)
    writeFileSync(join(dir, 'small.jpg'), smallJpg)
    writeFileSync(join(dir, 'big-photo.jpg'), bigHeadlessJpg)
    writeFileSync(join(dir, 'giant.png'), giantDimensionsPng)

    const ctx = { launchDirectory: dir, sessionId: 'img-headless', supportsVision: true }

    // Headless under 5 MB limit returns raw bytes directly.
    const smallOut = await execDirectReadFile({ path: 'small.jpg' }, ctx)
    expect(smallOut.isError).toBe(false)
    expect(smallOut.images).toEqual([
      { kind: 'image', mediaType: 'image/jpeg', data: smallJpg.toString('base64') }
    ])

    // Headless over 5 MB limit still reports dimensions + orientation + size, explains why no image is attached.
    const bigOut = await execDirectReadFile({ path: 'big-photo.jpg' }, ctx)
    expect(bigOut.isError).toBe(false)
    expect(bigOut.images).toBeUndefined()
    expect(bigOut.text).toContain(
      'Picture big-photo.jpg: JPG, 3024 x 4032 pixels as you see it (stored on its side), 6.0 MB.'
    )
    expect(bigOut.text).toMatch(/above the 5\.0 MB limit.*headless/i)

    // >100MP image bomb never decodes or attaches image bytes.
    const giantOut = await execDirectReadFile({ path: 'giant.png' }, ctx)
    expect(giantOut.isError).toBe(false)
    expect(giantOut.images).toBeUndefined()
    expect(giantOut.text).toContain('Picture giant.png: PNG, 12000 x 12000 pixels,')
    expect(giantOut.text).toMatch(/exceed the safe viewing limit/i)

    // Desktop shrinker returns an image still > 5 MB -> returns summary line + clear reason.
    installDesktopPreparer(() => ({
      bytes: makeSyntheticPng(1600, 1600, MAX_DIRECT_IMAGE_BYTES + 200_000),
      mime: 'image/png'
    }))
    writeFileSync(join(dir, 'dense.png'), makeSyntheticPng(3000, 3000, MAX_DIRECT_IMAGE_BYTES + 500_000))
    const denseOut = await execDirectReadFile({ path: 'dense.png' }, ctx)
    expect(denseOut.isError).toBe(false)
    expect(denseOut.images).toBeUndefined()
    expect(denseOut.text).toContain('Picture dense.png: PNG, 3000 x 3000 pixels,')
    expect(denseOut.text).toMatch(/still .* after resizing/i)
  })

  it('returns clear errors on damaged/corrupt picture files without garbled output', async () => {
    const dir = makeDir()
    const validPng = makeRealPng(16, 16)
    writeFileSync(join(dir, 'trunc9.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]))
    writeFileSync(join(dir, 'cut-mid.png'), validPng.subarray(0, validPng.byteLength - 20))
    writeFileSync(join(dir, 'no-sof.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04]))
    writeFileSync(join(dir, 'broken.webp'), Buffer.from('RIFF\x18\x00\x00\x00WEBPVP8 \x0a\x00\x00\x00bad', 'latin1'))
    writeFileSync(join(dir, 'no-frame.gif'), Buffer.from('GIF89a\x10\x00\x10\x00\x00\x00\x00\x3b', 'latin1'))
    writeFileSync(join(dir, 'junk.jpg'), Buffer.from([0x00, 0xde, 0xad, 0xbe, 0xef, 0x00, 0x11]))

    const ctx = { launchDirectory: dir, sessionId: 'img-corrupt', supportsVision: true }
    for (const file of ['trunc9.png', 'cut-mid.png', 'no-sof.jpg', 'broken.webp', 'no-frame.gif', 'junk.jpg']) {
      const out = await execDirectReadFile({ path: file }, ctx)
      expect(out.isError, file).toBe(true)
      expect(out.images, file).toBeUndefined()
      expect(out.text, file).toContain(`Cannot open picture "${file}"`)
      expect(out.text, file).toMatch(/damaged|not a valid picture/i)
    }
  })

  it('uses pelago-direct-vision-gate when the model cannot see images while keeping the metadata text line', async () => {
    const dir = makeDir()
    const spy = vi.fn(simulatedDesktopPreparer)
    installDesktopPreparer(spy)
    writeFileSync(join(dir, 'photo.jpg'), makeJpeg({ width: 4032, height: 3024, orientation: 6 }))

    for (const ctx of [
      { launchDirectory: dir, sessionId: 'vis-false', supportsVision: false },
      { launchDirectory: dir, sessionId: 'vis-unknown' },
      {
        launchDirectory: dir,
        sessionId: 'vis-deepseek',
        activeSelection: { providerId: 'ds', modelId: 'deepseek-chat' }
      }
    ]) {
      const out = await execDirectReadFile({ path: 'photo.jpg' }, ctx)
      expect(out.isError).toBe(false)
      expect(out.images).toBeUndefined()
      expect(out.text).toContain('Picture photo.jpg: JPG, 3024 x 4032 pixels as you see it (stored on its side),')
      expect(out.text).toMatch(/Image output omitted/i)
    }
    expect(spy).not.toHaveBeenCalled()
  })

  it('enforces sandbox escapes, symlinks, readonly dirs, .env protection, .env renamed to x.png, and remote workspace bridge', async () => {
    const parent = makeDir('pelago-img-parent-')
    const ws = join(parent, 'workspace')
    const extReadonly = join(parent, 'shared-photos')
    mkdirSync(ws, { recursive: true })
    mkdirSync(extReadonly, { recursive: true })
    mkdirSync(join(ws, 'im-attachments'), { recursive: true })

    const pngBytes = makeRealPng(40, 30)
    const outsidePng = join(parent, 'outside.png')
    const readonlyPng = join(extReadonly, 'catalog.png')
    writeFileSync(outsidePng, pngBytes)
    writeFileSync(readonlyPng, pngBytes)
    writeFileSync(join(ws, 'im-attachments', 'receipt.png'), pngBytes)
    symlinkSync(outsidePng, join(ws, 'escape.png'))

    // Even if `.env` contains real PNG bytes, path protection still blocks reading it.
    writeFileSync(join(ws, '.env'), pngBytes)

    // `.env` text renamed to `x.png` has non-image contents -> must go through text path & secret scrubbing!
    const fakeSecret = ['sk', 'proj', 'renamedEnvSecret1234567890abcdef'].join('-')
    writeFileSync(join(ws, 'x.png'), `API_KEY=${fakeSecret}\nDB_HOST=localhost\n`, 'utf8')

    const baseCtx = { launchDirectory: ws, sessionId: 'img-sec', supportsVision: true, actsForOwner: true }

    await expect(execDirectReadFile({ path: '../outside.png' }, baseCtx)).rejects.toThrow(/escapes workspace/i)
    await expect(execDirectReadFile({ path: 'escape.png' }, baseCtx)).rejects.toThrow(/escapes workspace|symbolic link/i)
    await expect(execDirectReadFile({ path: '.env' }, baseCtx)).rejects.toThrow(/sensitive credential file/i)

    // Renamed `.env` (`x.png`) is read via text rules, never as an image, and secrets are scrubbed.
    const renamedOut = await executeDirectSandboxedTool('read_file', { path: 'x.png' }, {
      ...baseCtx,
      vaultSecrets: [fakeSecret]
    })
    expect(renamedOut.isError).toBe(false)
    expect(renamedOut.images).toBeUndefined()
    expect(renamedOut.text).toContain('File: x.png')
    expect(renamedOut.text).toContain('DB_HOST=localhost')
    expect(renamedOut.text).not.toContain(fakeSecret)

    // Readonly external dir & im-attachments/ work and keep untrustedSourceLabel.
    const roOut = await execDirectReadFile(
      { path: readonlyPng },
      { ...baseCtx, readonlyAllowedDirs: [extReadonly] }
    )
    expect(roOut.isError).toBe(false)
    expect(roOut.images).toHaveLength(1)
    expect(roOut.untrustedSourceLabel).toContain('Untrusted document content')

    const imOut = await execDirectReadFile({ path: 'im-attachments/receipt.png' }, baseCtx)
    expect(imOut.isError).toBe(false)
    expect(imOut.images).toHaveLength(1)
    expect(imOut.untrustedSourceLabel).toContain('Untrusted document content')

    // Remote workspace bridge: reads remote image (even with mismatched extension) and falls back to local readonly dir.
    const remoteSession = 'img-remote-bridge'
    const remotePng = makeRealPng(90, 60)
    const mockRemoteBridge: DirectWorkspaceBridge = {
      kind: 'ssh',
      rootPath: '/srv/project',
      assertDirectoryExists: async () => {},
      readBinaryFile: async (rawPath) => {
        if (rawPath === 'remote-pic.jpg') {
          return { buffer: remotePng, displayPath: 'remote-pic.jpg', resolvedPath: '/srv/project/remote-pic.jpg' }
        }
        throw new Error(`Not found on remote: ${rawPath}`)
      },
      readTextFile: async () => {
        throw new Error('readTextFile should not be required for binary/image reads')
      },
      writeTextFile: async () => { throw new Error('unused') },
      editTextFile: async () => { throw new Error('unused') },
      editHashlineFile: async () => { throw new Error('unused') },
      deleteFile: async () => { throw new Error('unused') },
      listFiles: async () => ({ text: '', isError: false }),
      grep: async () => ({ text: '', isError: false }),
      runCommand: async () => { throw new Error('unused') },
      computeDiff: () => undefined
    }
    registerSessionWorkspaceBridge(remoteSession, mockRemoteBridge)
    bridgeSessions.push(remoteSession)

    const remoteOut = await execDirectReadFile(
      { path: 'remote-pic.jpg' },
      { launchDirectory: ws, sessionId: remoteSession, supportsVision: true }
    )
    expect(remoteOut.isError).toBe(false)
    expect(remoteOut.text).toContain('Picture remote-pic.jpg: PNG, 90 x 60 pixels,')
    expect(remoteOut.images?.[0]?.mediaType).toBe('image/png')

    const remoteFallback = await execDirectReadFile(
      { path: readonlyPng },
      { launchDirectory: ws, sessionId: remoteSession, supportsVision: true, readonlyAllowedDirs: [extReadonly] }
    )
    expect(remoteFallback.isError).toBe(false)
    expect(remoteFallback.images).toHaveLength(1)
    expect(remoteFallback.untrustedSourceLabel).toContain('Untrusted document content')
  })
})

describe('Pelago Direct context budget, live-turn cap, and history replay for read_file pictures', () => {
  it('caps wire tool_result images to MAX_LIVE_TURN_TOOL_IMAGES even when reading many pictures in parallel and across iterations', async () => {
    const dir = makeDir('pelago-img-cap-')
    for (let i = 1; i <= 6; i += 1) {
      writeFileSync(join(dir, `p${i}.png`), makeRealPng(20 + i, 20))
    }

    const outboundWireImageCounts: number[] = []
    const outboundWireTexts: string[][] = []
    let turnStep = 0
    const streamIr = vi.fn(async (_meta, ir: ModelFabricIrRequest) => {
      turnStep += 1
      let imgCount = 0
      const toolTexts: string[] = []
      for (const msg of ir.messages) {
        for (const part of msg.parts) {
          if (part.kind === 'tool_result') {
            toolTexts.push(part.text)
            imgCount += part.images?.length ?? 0
          }
        }
      }
      outboundWireImageCounts.push(imgCount)
      outboundWireTexts.push(toolTexts)

      // Step 1: read 4 pictures in ONE parallel batch.
      // Step 2: read 2 more pictures sequentially.
      // Step 3: finish with answer.
      const step = turnStep
      return {
        providerId: 'mock-vis',
        modelId: 'gpt-4o',
        protocol: 'openai-chat' as const,
        events: (async function* () {
          if (step === 1) {
            for (const idx of [1, 2, 3, 4]) {
              yield { kind: 'block_start', blockKey: `tc${idx}`, blockKind: 'tool_call', callId: `c${idx}`, name: 'read_file' } as const
              yield { kind: 'block_delta', blockKey: `tc${idx}`, deltaType: 'tool_args', text: JSON.stringify({ path: `p${idx}.png` }) } as const
              yield { kind: 'block_stop', blockKey: `tc${idx}` } as const
            }
            yield { kind: 'stream_end', stopReason: 'tool_use' } as const
          } else if (step === 2) {
            for (const idx of [5, 6]) {
              yield { kind: 'block_start', blockKey: `tc${idx}`, blockKind: 'tool_call', callId: `c${idx}`, name: 'read_file' } as const
              yield { kind: 'block_delta', blockKey: `tc${idx}`, deltaType: 'tool_args', text: JSON.stringify({ path: `p${idx}.png` }) } as const
              yield { kind: 'block_stop', blockKey: `tc${idx}` } as const
            }
            yield { kind: 'stream_end', stopReason: 'tool_use' } as const
          } else {
            yield { kind: 'block_start', blockKey: 't0', blockKind: 'text' } as const
            yield { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: 'Checked all 6 pictures.' } as const
            yield { kind: 'block_stop', blockKey: 't0' } as const
            yield { kind: 'stream_end', stopReason: 'end_turn' } as const
          }
        })(),
        getUsage: () => ({ inputTokens: 100, outputTokens: 20, cacheReadTokens: 0, cacheCreationTokens: 0 })
      }
    })

    const journalItems: { itemId: string; body: Record<string, unknown> }[] = [
      {
        itemId: 'user-1',
        body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'Inspect p1 through p6.' }] }
      }
    ]
    const sink = {
      appendItem: vi.fn((identity: { recordId?: string; itemId?: string }, body: Record<string, unknown>) => {
        const id = identity.recordId ?? identity.itemId ?? `row-${journalItems.length}`
        const idx = journalItems.findIndex((entry) => entry.itemId === id)
        if (idx !== -1) {
          journalItems[idx] = { itemId: id, body }
        } else {
          journalItems.push({ itemId: id, body })
        }
      }),
      bindLiveText: vi.fn(),
      publishLiveText: vi.fn(),
      setContextUsage: vi.fn(),
      publish: vi.fn()
    }

    const res = await runPelagoDirectTurnLoop({
      sessionId: 'img-cap-loop',
      agent: 'pelago-direct',
      launchDirectory: dir,
      turnScope: { kind: 'turn', turnItemId: 'turn-1' },
      selection: { providerId: 'mock-vis', modelId: 'gpt-4o' },
      supportsVision: true,
      policyVerified: true,
      systemPrompts: ['You are Pelago Direct.'],
      history: [],
      userParts: [{ kind: 'text', text: 'Inspect p1 through p6.' }],
      permissionMode: 'ask',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set<string>(),
      prompts: new PelagoDirectPromptRegistry(),
      sink: sink as never,
      modelFabricService: { streamIr } as never,
      signal: new AbortController().signal
    })

    expect(res.outcome).toBe('completed')
    // Step 1 had 0 tool results; Step 2 (after 4 parallel reads) capped to 2; Step 3 (after 6 total reads) capped to 2!
    expect(outboundWireImageCounts).toEqual([0, MAX_LIVE_TURN_TOOL_IMAGES, MAX_LIVE_TURN_TOOL_IMAGES])
    // All 6 metadata lines remained in context on step 3, while earlier ones note image omission.
    const finalToolTexts = outboundWireTexts[2]!
    expect(finalToolTexts).toHaveLength(6)
    for (let i = 1; i <= 6; i += 1) {
      expect(finalToolTexts[i - 1]).toContain(`Picture p${i}.png: PNG, ${20 + i} x 20 pixels,`)
    }
    expect(finalToolTexts[0]).toContain('[older image omitted to keep context compact]')
    expect(finalToolTexts[3]).toContain('[older image omitted to keep context compact]')
    expect(finalToolTexts[5]).not.toContain('omitted')

    // Replaying the journal for the next turn keeps all 6 text summaries and zero raw image payloads.
    const replayed = await replayJournalToIrMessagesWithMeta(
      {
        contextFloor: async () => null,
        visitItems: async (_opts, visitor) => {
          journalItems.forEach((entry, index) => {
            visitor(entry.itemId, index + 1, entry.body as never, undefined as never, {
              itemId: entry.itemId,
              sequence: index + 1,
              body: entry.body
            } as never)
          })
        }
      },
      { supportsVision: true }
    )
    const replayedResults = replayed.messages.flatMap((m) =>
      m.parts.filter((p) => p.kind === 'tool_result')
    )
    expect(replayedResults.length).toBeGreaterThanOrEqual(6)
    expect(replayedResults.every((p) => !p.images || p.images.length === 0)).toBe(true)
    expect(replayedResults.some((p) => p.text.includes('Picture p1.png: PNG, 21 x 20 pixels,'))).toBe(true)
  })

  it('accounts for read_file image tokens in context budget and strips them under compaction and emergency overflow', async () => {
    const withImage: ModelFabricIrMessage = {
      role: 'user',
      parts: [
        {
          kind: 'tool_result',
          callId: 'c1',
          name: 'read_file',
          callKind: 'function',
          text: 'Picture photo.png: PNG, 800 x 600 pixels, 100.0 KB.',
          isError: false,
          images: [{ kind: 'image', mediaType: 'image/png', data: 'AAAA' }]
        }
      ]
    }
    const textOnly: ModelFabricIrMessage = {
      role: 'user',
      parts: [
        {
          kind: 'tool_result',
          callId: 'c1',
          name: 'read_file',
          callKind: 'function',
          text: 'Picture photo.png: PNG, 800 x 600 pixels, 100.0 KB.',
          isError: false
        }
      ]
    }
    expect(estimateIrMessageTokens(withImage) - estimateIrMessageTokens(textOnly)).toBe(1_600)

    const liveMsgs: ModelFabricIrMessage[] = [
      { role: 'user', parts: [{ kind: 'text', text: 'Inspect photo' }] },
      { role: 'assistant', parts: [{ kind: 'tool_call', id: 'c1', name: 'read_file', argsJson: '{"path":"photo.png"}', callKind: 'function' }] },
      structuredClone(withImage),
      { role: 'assistant', parts: [{ kind: 'text', text: 'x'.repeat(2_000) }] }
    ]
    const compacted = compactLiveTurnMessages(liveMsgs, { maxTokens: 900, pinnedCurrentTurnIndex: 0 })
    const remainingImages = compacted.messages.flatMap((m) =>
      m.parts.flatMap((p) => (p.kind === 'tool_result' ? (p.images ?? []) : []))
    )
    expect(remainingImages).toHaveLength(0)

    const overflowMsgs: ModelFabricIrMessage[] = [structuredClone(withImage)]
    const emergency = await applyEmergencyOverflowCompaction({
      messages: overflowMsgs,
      pinnedCurrentTurnIndex: 0,
      liveTurnTokenBudget: 4_000,
      digestMaxBytes: 1_024,
      retryIndex: 1
    })
    expect(emergency.progressed).toBe(true)
    const afterEmergency = overflowMsgs[0]!.parts[0]!
    expect(afterEmergency.kind === 'tool_result' && afterEmergency.images).toBeUndefined()
  })

  it('documents image support concisely in read_file (full & compact) and bot doc read specs', () => {
    const fullRead = PELAGO_DIRECT_TOOLS.find((t) => t.name === 'read_file')!
    const compactRead = buildCompactIrTool(fullRead)
    const docReadSpec = PELAGO_EMPLOYEE_TOOL_COMMAND_SPECS.find((s) => s.path.join(' ') === 'bot doc read')!

    expect(fullRead.description).toMatch(/PNG\/JPG\/GIF\/WebP/i)
    expect(compactRead.description).toMatch(/PNG\/JPG\/GIF\/WebP/i)
    expect(docReadSpec.summary).toMatch(/PNG\/JPG\/GIF\/WebP/i)
  })
})
