// Zero-dependency pure-TypeScript Protobuf wire codec for Feishu/Lark official `pbbp2.Frame`.
// Spec: Header(1=key, 2=value), Frame(1=SeqID uint64, 2=LogID uint64, 3=service int32,
// 4=method int32 [0=CONTROL,1=DATA], 5=headers, 6=payloadEncoding, 7=payloadType, 8=payload, 9=LogIDNew).

export const PBBP2_METHOD_CONTROL = 0
export const PBBP2_METHOD_DATA = 1

export type Pbbp2Header = {
  key: string
  value: string
}

export type Pbbp2Frame = {
  seqId: bigint
  logId: bigint
  service: number
  method: number
  headers: Pbbp2Header[]
  payloadEncoding?: string
  payloadType?: string
  payload?: Uint8Array
  logIdNew?: string
}

const MAX_VARINT_BYTES = 10
const UINT64_MASK = (1n << 64n) - 1n
const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder('utf-8', { fatal: false })

function writeVarint(out: number[], raw: bigint): void {
  let v = raw & UINT64_MASK
  while (v >= 0x80n) {
    out.push(Number((v & 0x7fn) | 0x80n))
    v >>= 7n
  }
  out.push(Number(v))
}

function writeTag(out: number[], fieldNumber: number, wireType: number): void {
  writeVarint(out, BigInt((fieldNumber << 3) | wireType))
}

function writeBytesField(out: number[], fieldNumber: number, bytes: Uint8Array): void {
  writeTag(out, fieldNumber, 2)
  writeVarint(out, BigInt(bytes.byteLength))
  for (let i = 0; i < bytes.byteLength; i += 1) {
    out.push(bytes[i]!)
  }
}

function writeStringField(out: number[], fieldNumber: number, text: string): void {
  writeBytesField(out, fieldNumber, textEncoder.encode(text))
}

function encodeHeader(header: Pbbp2Header): Uint8Array {
  const out: number[] = []
  writeStringField(out, 1, header.key)
  writeStringField(out, 2, header.value)
  return Uint8Array.from(out)
}

/** Encodes a `pbbp2.Frame` (proto2 required fields 1..4 are always emitted explicitly). */
export function encodePbbp2Frame(frame: Pbbp2Frame): Uint8Array {
  const out: number[] = []
  writeTag(out, 1, 0)
  writeVarint(out, frame.seqId)
  writeTag(out, 2, 0)
  writeVarint(out, frame.logId)
  writeTag(out, 3, 0)
  writeVarint(out, BigInt(Math.trunc(frame.service)))
  writeTag(out, 4, 0)
  writeVarint(out, BigInt(Math.trunc(frame.method)))
  for (const header of frame.headers) {
    writeBytesField(out, 5, encodeHeader(header))
  }
  if (frame.payloadEncoding !== undefined) {
    writeStringField(out, 6, frame.payloadEncoding)
  }
  if (frame.payloadType !== undefined) {
    writeStringField(out, 7, frame.payloadType)
  }
  if (frame.payload !== undefined) {
    writeBytesField(out, 8, frame.payload)
  }
  if (frame.logIdNew !== undefined) {
    writeStringField(out, 9, frame.logIdNew)
  }
  return Uint8Array.from(out)
}

type Cursor = { buf: Uint8Array; pos: number; end: number }

function readVarint(c: Cursor): bigint {
  let result = 0n
  let shift = 0n
  for (let i = 0; i < MAX_VARINT_BYTES; i += 1) {
    if (c.pos >= c.end) {
      throw new Error('Unexpected EOF while reading protobuf varint.')
    }
    const byte = c.buf[c.pos++]!
    result |= BigInt(byte & 0x7f) << shift
    if ((byte & 0x80) === 0) {
      return result & UINT64_MASK
    }
    shift += 7n
  }
  throw new Error('Malformed protobuf varint (>10 bytes).')
}

function readLengthDelimited(c: Cursor): Uint8Array {
  const lenBig = readVarint(c)
  if (lenBig > BigInt(c.end - c.pos)) {
    throw new Error('Protobuf length-delimited field exceeds buffer bounds.')
  }
  const len = Number(lenBig)
  const slice = c.buf.subarray(c.pos, c.pos + len)
  c.pos += len
  return slice
}

function skipUnknownField(c: Cursor, wireType: number): void {
  if (wireType === 0) {
    readVarint(c)
    return
  }
  if (wireType === 1) {
    if (c.pos + 8 > c.end) {
      throw new Error('Protobuf fixed64 exceeds buffer bounds.')
    }
    c.pos += 8
    return
  }
  if (wireType === 2) {
    readLengthDelimited(c)
    return
  }
  if (wireType === 5) {
    if (c.pos + 4 > c.end) {
      throw new Error('Protobuf fixed32 exceeds buffer bounds.')
    }
    c.pos += 4
    return
  }
  throw new Error(`Unsupported protobuf wire type: ${wireType}.`)
}

function readTag(c: Cursor): { field: number; wire: number } {
  const tag = readVarint(c)
  if (tag === 0n || tag > 0xffff_ffffn) {
    throw new Error('Invalid protobuf tag.')
  }
  return { field: Number(tag >> 3n), wire: Number(tag & 7n) }
}

function decodeHeader(bytes: Uint8Array): Pbbp2Header {
  const c: Cursor = { buf: bytes, pos: 0, end: bytes.byteLength }
  let key = ''
  let value = ''
  while (c.pos < c.end) {
    const { field, wire } = readTag(c)
    if (field === 1 && wire === 2) {
      key = textDecoder.decode(readLengthDelimited(c))
    } else if (field === 2 && wire === 2) {
      value = textDecoder.decode(readLengthDelimited(c))
    } else {
      skipUnknownField(c, wire)
    }
  }
  return { key, value }
}

/** Decodes a binary `pbbp2.Frame`, preserving full uint64 precision and skipping unknown fields. */
export function decodePbbp2Frame(bytes: Uint8Array): Pbbp2Frame {
  const c: Cursor = { buf: bytes, pos: 0, end: bytes.byteLength }
  const frame: Pbbp2Frame = { seqId: 0n, logId: 0n, service: 0, method: 0, headers: [] }
  while (c.pos < c.end) {
    const { field, wire } = readTag(c)
    if (field === 1 && wire === 0) {
      frame.seqId = readVarint(c)
    } else if (field === 2 && wire === 0) {
      frame.logId = readVarint(c)
    } else if (field === 3 && wire === 0) {
      frame.service = Number(BigInt.asIntN(32, readVarint(c)))
    } else if (field === 4 && wire === 0) {
      frame.method = Number(BigInt.asIntN(32, readVarint(c)))
    } else if (field === 5 && wire === 2) {
      frame.headers.push(decodeHeader(readLengthDelimited(c)))
    } else if (field === 6 && wire === 2) {
      frame.payloadEncoding = textDecoder.decode(readLengthDelimited(c))
    } else if (field === 7 && wire === 2) {
      frame.payloadType = textDecoder.decode(readLengthDelimited(c))
    } else if (field === 8 && wire === 2) {
      frame.payload = Uint8Array.from(readLengthDelimited(c))
    } else if (field === 9 && wire === 2) {
      frame.logIdNew = textDecoder.decode(readLengthDelimited(c))
    } else {
      skipUnknownField(c, wire)
    }
  }
  return frame
}

export function pbbp2HeaderValue(frame: Pbbp2Frame, key: string): string | undefined {
  return frame.headers.find((h) => h.key === key)?.value
}

export function buildPbbp2PingFrame(serviceId: number): Uint8Array {
  return encodePbbp2Frame({
    seqId: 0n,
    logId: 0n,
    service: serviceId,
    method: PBBP2_METHOD_CONTROL,
    headers: [{ key: 'type', value: 'ping' }]
  })
}

export function buildPbbp2AckFrame(
  inbound: Pbbp2Frame,
  ack: { code: number; headers?: Record<string, string>; data?: string },
  bizRtMs: number
): Uint8Array {
  const headers: Pbbp2Header[] = [
    ...inbound.headers,
    { key: 'biz_rt', value: String(Math.max(0, Math.round(bizRtMs))) }
  ]
  return encodePbbp2Frame({
    seqId: inbound.seqId,
    logId: inbound.logId,
    service: inbound.service,
    method: PBBP2_METHOD_DATA,
    headers,
    payload: textEncoder.encode(JSON.stringify(ack)),
    ...(inbound.logIdNew !== undefined ? { logIdNew: inbound.logIdNew } : {})
  })
}
