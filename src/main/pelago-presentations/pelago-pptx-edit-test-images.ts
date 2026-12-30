// Pure-TS decodable PNG and baseline JFIF JPEG test image generators for PowerPoint fixture tests.
import { crc32, deflateSync } from 'node:zlib'

/** Builds a real, fully decodable RGB PNG with colored fill, border, and diagonal stripe. */
export function makeRealPng(
  width: number,
  height: number,
  rgb: readonly [number, number, number],
  stripeRgb: readonly [number, number, number] = [255, 255, 255]
): Buffer {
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
  const stride = 1 + width * 3
  const raw = Buffer.alloc(height * stride)
  const border = Math.max(2, Math.floor(Math.min(width, height) / 24))
  for (let y = 0; y < height; y += 1) {
    const rowOff = y * stride
    raw[rowOff] = 0
    for (let x = 0; x < width; x += 1) {
      const isBorder = x < border || y < border || x >= width - border || y >= height - border
      const isStripe = Math.abs((x * height) / width - y) < Math.max(3, height / 28)
      const c = isBorder || isStripe ? stripeRgb : rgb
      const off = rowOff + 1 + x * 3
      raw[off] = c[0]
      raw[off + 1] = c[1]
      raw[off + 2] = c[2]
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ])
}

/** Builds a genuine baseline JFIF JPEG (`width x height`) decodable by real Microsoft PowerPoint. */
export function makeRealJpeg(
  width: number,
  height: number,
  rgb: readonly [number, number, number] = [210, 90, 60]
): Buffer {
  const [r, g, b] = rgb
  const clampDc = (v: number) => Math.max(-1000, Math.min(1000, Math.round(v * 8)))
  const yDc = clampDc(0.299 * r + 0.587 * g + 0.114 * b - 128)
  const cbDc = clampDc(-0.1687 * r - 0.3313 * g + 0.5 * b)
  const crDc = clampDc(0.5 * r - 0.4187 * g - 0.0813 * b)

  const dcCounts = [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0]
  const dcVals = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
  const acCounts = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
  const acVals = [0x00]

  const bits: number[] = []
  const pushBits = (val: number, n: number): void => {
    for (let i = n - 1; i >= 0; i -= 1) {
      bits.push((val >> i) & 1)
    }
  }
  const emitDc = (diff: number): void => {
    if (diff === 0) {
      pushBits(0, 1)
      return
    }
    const abs = Math.abs(diff)
    let cat = 0
    while (1 << cat <= abs) {
      cat += 1
    }
    pushBits((1 << cat) - 1, cat)
    pushBits(0, 1)
    const mag = diff > 0 ? diff : diff + (1 << cat) - 1
    pushBits(mag, cat)
  }

  const mcuCount = Math.ceil(width / 8) * Math.ceil(height / 8)
  for (let i = 0; i < mcuCount; i += 1) {
    emitDc(i === 0 ? yDc : 0)
    pushBits(0, 1)
    emitDc(i === 0 ? cbDc : 0)
    pushBits(0, 1)
    emitDc(i === 0 ? crDc : 0)
    pushBits(0, 1)
  }
  while (bits.length % 8 !== 0) {
    bits.push(1)
  }
  const scanBytes: number[] = []
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0
    for (let j = 0; j < 8; j += 1) {
      byte = (byte << 1) | bits[i + j]!
    }
    scanBytes.push(byte)
    if (byte === 0xff) {
      scanBytes.push(0x00)
    }
  }

  const seg = (marker: number, payload: number[]): Buffer =>
    Buffer.from([0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 0xff, ...payload])
  const dqt = seg(0xdb, [0x00, ...Array.from({ length: 64 }, () => 1)])
  const sof0 = seg(0xc0, [
    8, height >> 8, height & 0xff, width >> 8, width & 0xff, 3,
    1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0
  ])
  const dhtDc = seg(0xc4, [0x00, ...dcCounts, ...dcVals])
  const dhtAc = seg(0xc4, [0x10, ...acCounts, ...acVals])
  const sos = seg(0xda, [3, 1, 0x00, 2, 0x00, 3, 0x00, 0x00, 0x3f, 0x00])
  const app0 = seg(0xe0, [0x4a, 0x46, 0x49, 0x46, 0x00, 1, 1, 1, 0, 96, 0, 96, 0, 0])
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    app0,
    dqt,
    sof0,
    dhtDc,
    dhtAc,
    sos,
    Buffer.from(scanBytes),
    Buffer.from([0xff, 0xd9])
  ])
}
