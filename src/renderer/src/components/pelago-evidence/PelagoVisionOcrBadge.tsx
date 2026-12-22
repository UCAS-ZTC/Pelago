// Reusable Vision OCR badge and provenance notice for scanned PDFs across Evidence Drawer, Tool Card & Deliverables.
import { ScanText } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoExtractionMethod } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'

export function isVisionOcrMethod(value: unknown): value is 'vision_ocr' | 'mixed' {
  return value === 'vision_ocr' || value === 'mixed'
}

export function PelagoVisionOcrBadge({
  method
}: {
  method: PelagoExtractionMethod | string | undefined
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!isVisionOcrMethod(method)) {
    return null
  }
  return (
    <Badge variant="outline" data-pelago-vision-ocr-badge={method}>
      <ScanText className="size-2.5 shrink-0 text-primary" aria-hidden />
      <span>
        {method === 'mixed'
          ? t('pelago.evidence.visionOcrMixedBadge', 'Mixed · Vision OCR')
          : t('pelago.evidence.visionOcrBadge', 'Vision OCR')}
      </span>
    </Badge>
  )
}

export function PelagoVisionOcrBanner({
  method,
  ocrModel,
  ocrPages
}: {
  method: PelagoExtractionMethod | undefined
  ocrModel?: string
  ocrPages?: readonly number[]
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!isVisionOcrMethod(method)) {
    return null
  }
  const pagesLabel =
    ocrPages && ocrPages.length > 0
      ? ocrPages.length <= 8
        ? ocrPages.map((p) => `P.${p}`).join(', ')
        : `${ocrPages.slice(0, 6).map((p) => `P.${p}`).join(', ')} (+${ocrPages.length - 6})`
      : null
  return (
    <div
      role="status"
      data-pelago-vision-ocr-banner=""
      className="flex items-start gap-1.5 rounded-md border border-primary/25 bg-primary/5 px-2.5 py-1.5 text-2xs text-foreground/90"
    >
      <ScanText className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden />
      <span className="min-w-0 flex-1 break-words leading-relaxed">
        {method === 'mixed'
          ? t(
              'pelago.evidence.visionOcrMixedNotice',
              'Some pages had no native text layer and were transcribed via Vision OCR{{pages}}{{model}}. Please double-check critical figures against the original scan.',
              {
                pages: pagesLabel ? ` (${pagesLabel})` : '',
                model: ocrModel ? ` · ${ocrModel}` : ''
              }
            )
          : t(
              'pelago.evidence.visionOcrNotice',
              'Scanned / image-only PDF transcribed via Vision OCR{{pages}}{{model}}. Citations align to the recognized text; verify fine print against the original scan if needed.',
              {
                pages: pagesLabel ? ` (${pagesLabel})` : '',
                model: ocrModel ? ` · ${ocrModel}` : ''
              }
            )}
      </span>
    </div>
  )
}
