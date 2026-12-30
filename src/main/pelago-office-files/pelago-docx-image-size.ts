// How large a picture stands on the page: what the writer asked for behind it (`![caption](a.jpg){width=8cm}`, or
// `![caption|8cm](a.jpg)`), otherwise full width but never more than half a page, so that a tall phone photo
// leaves room for the text.
import type { Root } from 'mdast'
import type { DocxImageAsset } from './pelago-docx-image-codec'

export const EMU_PER_INCH = 914_400
const EMU_PER_CM = 360_000
const EMU_PER_TWIP = 635
const HIGHEST_BY_ITSELF = 0.5
const HIGHEST_AS_ASKED = 0.95

/** `percent` counts against the width or height of the text area. */
type Length = { emu: number } | { percent: number }
export type DocxImageSize = { width?: Length; height?: Length }
/** The sizes that were asked for, by the node of the picture. */
export type DocxImageSizes = ReadonlyMap<object, DocxImageSize>

const LENGTH = String.raw`(\d{1,4}(?:\.\d{1,3})?)\s*(cm|mm|in|pt|px|%)?`
const ATTRIBUTES_RE = /^\s?\{([^{}\n]{1,120})\}/
const ATTRIBUTE_RE = new RegExp(String.raw`(?:^|[\s,;])(width|height)\s*[=:]\s*["']?${LENGTH}(?=["'\s,;]|$)`, 'gi')
const IN_CAPTION_RE = new RegExp(String.raw`\s*\|\s*(?:width\s*=\s*)?${LENGTH}\s*$`, 'i')
const EMU_PER_UNIT: Readonly<Record<string, number>> = {
  cm: EMU_PER_CM,
  mm: EMU_PER_CM / 10,
  in: EMU_PER_INCH,
  pt: EMU_PER_INCH / 72,
  px: EMU_PER_INCH / 96
}

function readLength(amount: string, unit = 'px'): Length | null {
  const value = Number(amount)
  const name = unit.toLowerCase()
  return value <= 0 ? null : name === '%' ? { percent: Math.min(100, value) } : { emu: value * EMU_PER_UNIT[name]! }
}

type TreeNode = { type: string; value?: string; alt?: string | null; children?: TreeNode[] }

/** Collects the sizes and takes them out of the text, where the reader would see them. */
export function takeImageSizes(root: Root): DocxImageSizes {
  const sizes = new Map<object, DocxImageSize>()
  const visit = (parent: TreeNode): void => {
    parent.children?.forEach((node, index) => {
      if (node.type !== 'image' && node.type !== 'imageReference') {
        visit(node)
        return
      }
      const size: DocxImageSize = {}
      const inCaption = IN_CAPTION_RE.exec(node.alt ?? '')
      const captionWidth = inCaption ? readLength(inCaption[1]!, inCaption[2]) : null
      if (inCaption && captionWidth) {
        node.alt = node.alt!.slice(0, inCaption.index)
        size.width = captionWidth
      }
      const behind = parent.children![index + 1]
      const attributes = behind?.type === 'text' ? ATTRIBUTES_RE.exec(behind.value ?? '') : null
      const asked = attributes ? [...attributes[1]!.matchAll(ATTRIBUTE_RE)] : []
      for (const [, side, amount, unit] of asked) {
        const length = readLength(amount!, unit)
        if (length) {
          size[side!.toLowerCase() === 'width' ? 'width' : 'height'] = length
        }
      }
      if (attributes && asked.length > 0) {
        behind!.value = behind!.value!.slice(attributes[0].length)
      }
      if (size.width || size.height) {
        sizes.set(node, size)
      }
    })
  }
  visit(root)
  return sizes
}

/** The picture keeps its shape and stays inside the page. It is enlarged only when that was asked for. */
export function computeDocxImageExtentEmu(
  asset: Pick<DocxImageAsset, 'widthPx' | 'heightPx' | 'dpiX' | 'dpiY'>,
  contentWidthTwips: number,
  contentHeightTwips: number,
  size: DocxImageSize = {}
): { cx: number; cy: number } {
  const naturalW = (asset.widthPx / asset.dpiX) * EMU_PER_INCH
  const naturalH = (asset.heightPx / asset.dpiY) * EMU_PER_INCH
  const areaW = Math.max(EMU_PER_INCH, contentWidthTwips * EMU_PER_TWIP)
  const areaH = contentHeightTwips * EMU_PER_TWIP
  const asked = [
    [size.width, areaW, naturalW],
    [size.height, areaH, naturalH]
  ] as const
  const scales = asked.flatMap(([length, area, natural]) =>
    length ? [('emu' in length ? length.emu : (area * length.percent) / 100) / natural] : []
  )
  const highest = Math.max(EMU_PER_INCH, Math.floor(areaH * (scales.length > 0 ? HIGHEST_AS_ASKED : HIGHEST_BY_ITSELF)))
  const scale = Math.min(...(scales.length > 0 ? scales : [1]), areaW / naturalW, highest / naturalH)
  return {
    cx: Math.max(1, Math.round(naturalW * scale)),
    cy: Math.max(1, Math.round(naturalH * scale))
  }
}

/** `8.3 x 11 cm`, for the answer to the one who wrote the document. */
export function imageSizeInCm({ cx, cy }: { cx: number; cy: number }): string {
  const cm = (emu: number): string => String(Math.round((emu / EMU_PER_CM) * 10) / 10)
  return `${cm(cx)} x ${cm(cy)} cm`
}
