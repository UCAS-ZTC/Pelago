// Unified legacy Office & WPS binary format detection with clear one-step conversion guidance.

export type LegacyOfficeFormatInfo = {
  extLabel: string
  modernExt: string
  isWps: boolean
}

export const LEGACY_OFFICE_MODERN_EXT: Readonly<Record<string, LegacyOfficeFormatInfo>> = {
  '.doc': { extLabel: '.doc', modernExt: '.docx', isWps: false },
  '.xls': { extLabel: '.xls', modernExt: '.xlsx', isWps: false },
  '.ppt': { extLabel: '.ppt', modernExt: '.pptx', isWps: false },
  '.wps': { extLabel: '.wps', modernExt: '.docx', isWps: true },
  '.et': { extLabel: '.et', modernExt: '.xlsx', isWps: true },
  '.dps': { extLabel: '.dps', modernExt: '.pptx', isWps: true }
}

const LEGACY_OFFICE_MIME_MAP: Readonly<Record<string, LegacyOfficeFormatInfo>> = {
  'application/msword': LEGACY_OFFICE_MODERN_EXT['.doc']!,
  'application/vnd.ms-word': LEGACY_OFFICE_MODERN_EXT['.doc']!,
  'application/vnd.ms-excel': LEGACY_OFFICE_MODERN_EXT['.xls']!,
  'application/vnd.ms-powerpoint': LEGACY_OFFICE_MODERN_EXT['.ppt']!,
  'application/wps-office.wps': LEGACY_OFFICE_MODERN_EXT['.wps']!,
  'application/kswps': LEGACY_OFFICE_MODERN_EXT['.wps']!,
  'application/wps-office.et': LEGACY_OFFICE_MODERN_EXT['.et']!,
  'application/kset': LEGACY_OFFICE_MODERN_EXT['.et']!,
  'application/wps-office.dps': LEGACY_OFFICE_MODERN_EXT['.dps']!,
  'application/ksdps': LEGACY_OFFICE_MODERN_EXT['.dps']!
}

/** Checks full 8-byte OLE2 Compound Binary File signature (`D0 CF 11 E0 A1 B1 1A E1`). */
export function hasOle2CompoundHeader(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 &&
    bytes[5] === 0xb1 &&
    bytes[6] === 0x1a &&
    bytes[7] === 0xe1
  )
}

export function detectLegacyOfficeFormat(input: {
  ext?: string
  mime?: string
  bytes?: Uint8Array
}): LegacyOfficeFormatInfo | null {
  const normExt = input.ext?.trim().toLowerCase() ?? ''
  if (normExt && LEGACY_OFFICE_MODERN_EXT[normExt]) {
    return LEGACY_OFFICE_MODERN_EXT[normExt]!
  }
  const normMime = input.mime?.split(';', 1)[0]?.trim().toLowerCase() ?? ''
  if (normMime && LEGACY_OFFICE_MIME_MAP[normMime]) {
    return LEGACY_OFFICE_MIME_MAP[normMime]!
  }
  if (input.bytes && hasOle2CompoundHeader(input.bytes)) {
    return { extLabel: normExt || 'OLE2', modernExt: '.docx / .xlsx / .pptx', isWps: false }
  }
  return null
}

/** Returns a safe, one-step conversion hint for blocked legacy binary Office or WPS files. */
export function formatLegacyOfficeConversionHint(
  displayLabel: string,
  info: LegacyOfficeFormatInfo,
  locale: 'en' | 'zh' | 'zh-Hant' | 'bilingual' = 'bilingual'
): string {
  const safeLabel = displayLabel.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 140)
  const kindEn = info.isWps ? `WPS format (${info.extLabel})` : `legacy binary Office format (${info.extLabel})`
  const kindZh = info.isWps ? `WPS 专有格式（${info.extLabel}）` : `旧版二进制 Office 格式（${info.extLabel}）`
  const kindHant = info.isWps ? `WPS 專有格式（${info.extLabel}）` : `舊版二進位 Office 格式（${info.extLabel}）`
  const en = `Blocked ${kindEn} "${safeLabel}" for safety. Open it in Office/WPS -> File -> Save As ${info.modernExt} or PDF, then try again.`
  const zh = `出于安全考虑暂不支持直接读取${kindZh}「${safeLabel}」。请在 Office 或 WPS 中点击「文件 → 另存为 ${info.modernExt} 或 PDF」后再重试。`
  const hant = `基於安全考量暫不支援直接讀取${kindHant}「${safeLabel}」。請在 Office 或 WPS 中點擊「檔案 → 另存為 ${info.modernExt} 或 PDF」後再重試。`
  if (locale === 'en') {
    return en
  }
  if (locale === 'zh') {
    return zh
  }
  if (locale === 'zh-Hant') {
    return hant
  }
  return `${en} / ${zh}`
}
