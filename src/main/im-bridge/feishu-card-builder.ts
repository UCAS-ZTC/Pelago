// Official Feishu Interactive Card JSON 2.0 builder strictly bounded under 28 KiB UTF-8.
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'

const MAX_FEISHU_CARD_BYTES = 28 * 1024
const textEncoder = new TextEncoder()

export type FeishuCardButton = {
  id: string
  label: string
  style?: 'primary' | 'default' | 'danger'
  callbackValue: Record<string, string>
  disabled?: boolean
}

export type FeishuCardTemplate = 'blue' | 'green' | 'orange' | 'red' | 'grey' | 'turquoise'

export type FeishuCard20Document = {
  schema: '2.0'
  config: { update_multi: true }
  header: {
    title: { tag: 'plain_text'; content: string }
    template: FeishuCardTemplate
  }
  body: { elements: Record<string, unknown>[] }
}

function safeCardElementId(index: number, rawId: string): string {
  const suffix = rawId.replace(/[^A-Za-z0-9_]/g, '_')
  return `b${index}_${suffix}`.slice(0, 20)
}

function escapeFeishuCardFontText(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function assembleCard20(params: {
  title: string
  markdown: string
  template?: FeishuCardTemplate
  footerNote?: string
  buttons?: readonly FeishuCardButton[]
}): FeishuCard20Document {
  const elements: Record<string, unknown>[] = [{ tag: 'markdown', content: params.markdown }]
  if (params.buttons && params.buttons.length > 0) {
    const capped = params.buttons.slice(0, 12)
    const rowSize = capped.length <= 4 ? capped.length : 3
    for (let start = 0; start < capped.length; start += rowSize) {
      const slice = capped.slice(start, start + rowSize)
      const columns = slice.map((btn, offset) => ({
        tag: 'column',
        width: 'auto',
        elements: [
          {
            tag: 'button',
            element_id: safeCardElementId(start + offset, btn.id),
            text: { tag: 'plain_text', content: sliceAtCodeUnitLimit(btn.label, 32) },
            type:
              btn.style === 'primary' ? 'primary' : btn.style === 'danger' ? 'danger' : 'default',
            disabled: btn.disabled === true,
            behaviors: [{ type: 'callback', value: btn.callbackValue }]
          }
        ]
      }))
      elements.push({
        tag: 'column_set',
        flex_mode: 'none',
        horizontal_spacing: 'small',
        columns
      })
    }
  }
  if (params.footerNote) {
    elements.push({
      tag: 'markdown',
      content: `<font color="grey">${escapeFeishuCardFontText(sliceAtCodeUnitLimit(params.footerNote, 300))}</font>`
    })
  }
  return {
    schema: '2.0',
    config: { update_multi: true },
    header: {
      title: { tag: 'plain_text', content: sliceAtCodeUnitLimit(params.title, 120) },
      template: params.template ?? 'blue'
    },
    body: { elements }
  }
}

function serializedByteLength(doc: FeishuCard20Document): number {
  return textEncoder.encode(JSON.stringify(doc)).byteLength
}

/** Builds an official Feishu Interactive Card JSON 2.0 document strictly bounded under 28 KiB UTF-8. */
export function buildFeishuCard20(params: {
  title: string
  markdown: string
  template?: FeishuCardTemplate
  footerNote?: string
  buttons?: readonly FeishuCardButton[]
}): FeishuCard20Document {
  let doc = assembleCard20(params)
  if (serializedByteLength(doc) <= MAX_FEISHU_CARD_BYTES) {
    return doc
  }
  const suffix = '\n\n…(truncated)'
  const tryFit = (footerNote: string | undefined): FeishuCard20Document | null => {
    const emptyDoc = assembleCard20({ ...params, markdown: suffix, footerNote })
    if (serializedByteLength(emptyDoc) > MAX_FEISHU_CARD_BYTES) {
      return null
    }
    let lo = 0
    let hi = params.markdown.length
    let best = emptyDoc
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1
      const candidateMd = `${sliceAtCodeUnitLimit(params.markdown, mid)}${suffix}`
      const candidate = assembleCard20({ ...params, markdown: candidateMd, footerNote })
      if (serializedByteLength(candidate) <= MAX_FEISHU_CARD_BYTES) {
        best = candidate
        lo = mid + 1
      } else {
        hi = mid - 1
      }
    }
    return best
  }
  doc =
    tryFit(params.footerNote) ?? tryFit(undefined) ?? assembleCard20({ ...params, markdown: '' })
  if (serializedByteLength(doc) > MAX_FEISHU_CARD_BYTES) {
    throw new Error(`Feishu Card 2.0 metadata/buttons exceed ${MAX_FEISHU_CARD_BYTES} bytes.`)
  }
  return doc
}
