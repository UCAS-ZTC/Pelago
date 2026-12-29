// Zero-dependency 64x64 solid-color PNG generator (`node:zlib`) for internal vision capability checks.
import { randomInt } from 'node:crypto'
import { deflateSync } from 'node:zlib'

export const VISION_PROBE_COLORS = ['red', 'green', 'blue'] as const
export type VisionProbeColor = (typeof VISION_PROBE_COLORS)[number]

export const VISION_PROBE_PROMPT =
  'Which color fills this image? Answer with one word: red, green or blue.'

const PNG_WIDTH = 64
const PNG_HEIGHT = 64
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const COLOR_RGB: Readonly<Record<VisionProbeColor, readonly [number, number, number]>> = {
  red: [255, 0, 0],
  green: [0, 255, 0],
  blue: [0, 0, 255]
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC32_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function encodePngChunk(type: string, data: Buffer): Buffer {
  const typeBytes = Buffer.from(type, 'ascii')
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const crcInput = Buffer.concat([typeBytes, data])
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(crcInput), 0)
  return Buffer.concat([len, crcInput, crcBuf])
}

function buildSolidColorPng(color: VisionProbeColor): Buffer {
  const [r, g, b] = COLOR_RGB[color]
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(PNG_WIDTH, 0)
  ihdr.writeUInt32BE(PNG_HEIGHT, 4)
  ihdr[8] = 8 // 8-bit depth
  ihdr[9] = 2 // Truecolor RGB
  ihdr[10] = 0 // Deflate compression
  ihdr[11] = 0 // Adaptive filtering
  ihdr[12] = 0 // Non-interlaced

  const stride = 1 + PNG_WIDTH * 3
  const raw = Buffer.alloc(stride * PNG_HEIGHT)
  for (let y = 0; y < PNG_HEIGHT; y += 1) {
    const rowStart = y * stride
    raw[rowStart] = 0 // Filter type 0 (None)
    for (let x = 0; x < PNG_WIDTH; x += 1) {
      const px = rowStart + 1 + x * 3
      raw[px] = r
      raw[px + 1] = g
      raw[px + 2] = b
    }
  }
  const idat = deflateSync(raw, { level: 9 })
  return Buffer.concat([
    PNG_SIGNATURE,
    encodePngChunk('IHDR', ihdr),
    encodePngChunk('IDAT', idat),
    encodePngChunk('IEND', Buffer.alloc(0))
  ])
}

const pngBufferCache = new Map<VisionProbeColor, Buffer>()
const pngBase64Cache = new Map<VisionProbeColor, string>()

/** Returns a valid 64x64 solid-color RGB PNG buffer for the requested primary color. */
export function generateSolidColorPngBuffer(color: VisionProbeColor): Buffer {
  let buf = pngBufferCache.get(color)
  if (!buf) {
    buf = buildSolidColorPng(color)
    pngBufferCache.set(color, buf)
  }
  return buf
}

/** Returns the base64-encoded 64x64 solid-color RGB PNG for the requested primary color. */
export function generateSolidColorPngBase64(color: VisionProbeColor): string {
  let encoded = pngBase64Cache.get(color)
  if (!encoded) {
    encoded = generateSolidColorPngBuffer(color).toString('base64')
    pngBase64Cache.set(color, encoded)
  }
  return encoded
}

/** Returns all three probe colors in a uniformly shuffled order using `node:crypto`. */
export function pickShuffledVisionProbeColors(): readonly [
  VisionProbeColor,
  VisionProbeColor,
  VisionProbeColor
] {
  const arr: VisionProbeColor[] = [...VISION_PROBE_COLORS]
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1)
    const tmp = arr[i]!
    arr[i] = arr[j]!
    arr[j] = tmp
  }
  return [arr[0]!, arr[1]!, arr[2]!]
}
