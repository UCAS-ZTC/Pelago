import { PNG } from 'pngjs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type FakeNativeImage = {
  width: number
  height: number
  bitmap: Buffer
  isEmpty: () => boolean
  getSize: () => { width: number; height: number }
  resize: (opts: { width: number; height: number; quality?: string }) => FakeNativeImage
  toBitmap: () => Buffer
  toPNG: () => Buffer
  toJPEG: (quality: number) => Buffer
}

const recorded = {
  resizeCalls: [] as { width: number; height: number; quality?: string }[],
  toPngCalls: 0,
  toJpegQualities: [] as number[],
  createFromBitmapSizes: [] as { width: number; height: number }[],
  lastCreatedBitmap: null as Buffer | null
}

function makeFakeImage(width: number, height: number, bitmap: Buffer): FakeNativeImage {
  return {
    width,
    height,
    bitmap,
    isEmpty: () => width <= 0 || height <= 0 || bitmap.byteLength === 0,
    getSize: () => ({ width, height }),
    resize: (opts) => {
      recorded.resizeCalls.push(opts)
      const next = Buffer.alloc(opts.width * opts.height * 4)
      for (let y = 0; y < opts.height; y += 1) {
        const sy = Math.min(height - 1, Math.floor((y * height) / opts.height))
        for (let x = 0; x < opts.width; x += 1) {
          const sx = Math.min(width - 1, Math.floor((x * width) / opts.width))
          const s = (sy * width + sx) * 4
          const d = (y * opts.width + x) * 4
          bitmap.copy(next, d, s, s + 4)
        }
      }
      return makeFakeImage(opts.width, opts.height, next)
    },
    toBitmap: () => Buffer.from(bitmap),
    toPNG: () => {
      recorded.toPngCalls += 1
      const png = new PNG({ width, height })
      bitmap.copy(png.data)
      return PNG.sync.write(png)
    },
    toJPEG: (quality: number) => {
      recorded.toJpegQualities.push(quality)
      const buf = Buffer.alloc(17)
      buf[0] = 0xff
      buf[1] = 0xd8
      buf[2] = 0xff
      buf[3] = 0xc0
      buf.writeUInt16BE(11, 4)
      buf[6] = 8
      buf.writeUInt16BE(height, 7)
      buf.writeUInt16BE(width, 9)
      buf[11] = 1
      buf[12] = 1
      buf[13] = 0x11
      buf[14] = 0
      buf[15] = 0xff
      buf[16] = 0xd9
      return buf
    }
  }
}

const mockCreateFromBuffer = vi.fn((buf: Buffer): FakeNativeImage => {
  if (buf.byteLength >= 8 && buf[0] === 0x89 && buf[1] === 0x50) {
    const decoded = PNG.sync.read(buf)
    return makeFakeImage(decoded.width, decoded.height, Buffer.from(decoded.data))
  }
  if (buf.byteLength >= 12 && buf[0] === 0xff && buf[1] === 0xd8) {
    // Parse custom test payload header: SOI + APP2(4-byte w,h + raw RGBA pixels) or empty.
    if (buf[2] === 0xff && buf[3] === 0xe2) {
      const w = buf.readUInt16BE(6)
      const h = buf.readUInt16BE(8)
      return makeFakeImage(w, h, Buffer.from(buf.subarray(10, 10 + w * h * 4)))
    }
  }
  return makeFakeImage(0, 0, Buffer.alloc(0))
})

vi.mock('electron', () => ({
  nativeImage: {
    createFromBuffer: (buf: Buffer) => mockCreateFromBuffer(buf),
    createFromBitmap: (bitmap: Buffer, size: { width: number; height: number }) => {
      recorded.createFromBitmapSizes.push(size)
      recorded.lastCreatedBitmap = Buffer.from(bitmap)
      return makeFakeImage(size.width, size.height, Buffer.from(bitmap))
    }
  }
}))

import { prepareElectronDocxImage } from './electron-docx-image'

function makeTestPng(width: number, height: number, alphaAtZero: number): Buffer {
  const png = new PNG({ width, height })
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = 100
    png.data[i + 1] = 150
    png.data[i + 2] = 200
    png.data[i + 3] = 255
  }
  png.data[3] = alphaAtZero
  return PNG.sync.write(png)
}

function makeFakeJpegWithPixels(width: number, height: number, bitmap: Buffer): Buffer {
  const header = Buffer.alloc(10)
  header[0] = 0xff
  header[1] = 0xd8
  header[2] = 0xff
  header[3] = 0xe2
  header.writeUInt16BE(6 + bitmap.byteLength, 4)
  header.writeUInt16BE(width, 6)
  header.writeUInt16BE(height, 8)
  return Buffer.concat([header, bitmap])
}

beforeEach(() => {
  recorded.resizeCalls = []
  recorded.toPngCalls = 0
  recorded.toJpegQualities = []
  recorded.createFromBitmapSizes = []
  recorded.lastCreatedBitmap = null
})

describe('prepareElectronDocxImage', () => {
  it('keeps transparent PNGs as PNG while resizing to maxWidthPx', () => {
    const src = makeTestPng(40, 20, 0)
    const result = prepareElectronDocxImage({
      bytes: src,
      mime: 'image/png',
      maxWidthPx: 20,
      jpegQuality: 85,
      exifOrientation: 1
    })
    expect(result).not.toBeNull()
    expect(result!.mime).toBe('image/png')
    expect(recorded.resizeCalls).toEqual([{ width: 20, height: 10, quality: 'best' }])
    expect(recorded.toPngCalls).toBe(1)
    expect(recorded.toJpegQualities).toEqual([])
    const outPng = PNG.sync.read(Buffer.from(result!.bytes))
    expect([outPng.width, outPng.height]).toEqual([20, 10])
    expect(outPng.data[3]).toBe(0)
  })

  it('re-encodes opaque RGBA PNGs as JPEG at the requested quality', () => {
    const src = makeTestPng(40, 20, 255)
    const result = prepareElectronDocxImage({
      bytes: src,
      mime: 'image/png',
      maxWidthPx: 20,
      jpegQuality: 85,
      exifOrientation: 1
    })
    expect(result).not.toBeNull()
    expect(result!.mime).toBe('image/jpeg')
    expect(recorded.toPngCalls).toBe(0)
    expect(recorded.toJpegQualities).toEqual([85])
  })

  it('resizes and rotates EXIF orientation 6 JPEGs into exact upright pixels', () => {
    // 4x2 raw sensor image: top-left pixel (0,0) has R=11, bottom-left (0,1) has R=99.
    // Under orientation 6 (90° CW), upright is 2x4: (0,1) moves to top-left (0,0) and (0,0) moves to top-right (1,0).
    const bitmap = Buffer.alloc(4 * 2 * 4, 255)
    bitmap[0] = 11
    bitmap[4 * 4] = 99
    const src = makeFakeJpegWithPixels(4, 2, bitmap)
    const result = prepareElectronDocxImage({
      bytes: src,
      mime: 'image/jpeg',
      maxWidthPx: 2000,
      jpegQuality: 85,
      exifOrientation: 6
    })
    expect(result).not.toBeNull()
    expect(result!.mime).toBe('image/jpeg')
    expect(recorded.resizeCalls).toEqual([])
    expect(recorded.createFromBitmapSizes).toEqual([{ width: 2, height: 4 }])
    expect(recorded.lastCreatedBitmap![0]).toBe(99)
    expect(recorded.lastCreatedBitmap![4]).toBe(11)
    expect(recorded.toJpegQualities).toEqual([85])
  })

  it('scales EXIF orientation 6 JPEGs by upright width before rotating', () => {
    // Raw 40x30 with orientation 6 -> upright 30x40; maxWidthPx=15 -> target upright 15x20 -> raw resize 20x15.
    const bitmap = Buffer.alloc(40 * 30 * 4, 255)
    const src = makeFakeJpegWithPixels(40, 30, bitmap)
    const result = prepareElectronDocxImage({
      bytes: src,
      mime: 'image/jpeg',
      maxWidthPx: 15,
      jpegQuality: 85,
      exifOrientation: 6
    })
    expect(result).not.toBeNull()
    expect(recorded.resizeCalls).toEqual([{ width: 20, height: 15, quality: 'best' }])
    expect(recorded.createFromBitmapSizes).toEqual([{ width: 15, height: 20 }])
  })

  it('returns null safely when nativeImage cannot decode the buffer', () => {
    const result = prepareElectronDocxImage({
      bytes: Buffer.from('corrupt'),
      mime: 'image/jpeg',
      maxWidthPx: 2000,
      jpegQuality: 85,
      exifOrientation: 1
    })
    expect(result).toBeNull()
  })
})
