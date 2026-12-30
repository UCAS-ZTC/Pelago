// Layer 2 (0-Token) deterministic presentation preflight linter: overflow, fonts, contrast, safety & grounding.
import {
  getPresentationLayoutContract,
  PELAGO_DENSITY_BUDGETS,
  resolvePresentationThemePreset
} from '../../shared/pelago-presentations/pelago-presentation-themes'
import type {
  PelagoPresentationLintIssue,
  PelagoPresentationLintReport,
  PelagoPresentationSlideSpec,
  PelagoPresentationSpec
} from '../../shared/pelago-presentations/pelago-presentation-types'
import {
  lintPresentationGrounding,
  type GroundingLintContext
} from './pelago-presentation-grounding-lint'
import {
  computeContrastRatio,
  countSlideWords,
  estimateLinesInBox,
  estimateOverflowRatio,
  validateSafePresentationMedia
} from './pelago-presentation-lint-helpers'

export { computeContrastRatio, validateSafePresentationMedia }

function lintSlideLayoutAndBounds(
  slide: PelagoPresentationSlideSpec,
  spec: PelagoPresentationSpec,
  issues: PelagoPresentationLintIssue[]
): void {
  const contract = getPresentationLayoutContract(slide.layout)
  const densityBudget = PELAGO_DENSITY_BUDGETS[spec.design.density]
  const minTitlePt = Math.max(spec.design.minTitleFontPt, densityBudget.minTitleFontPt)
  const minBodyPt = Math.max(spec.design.minBodyFontPt, densityBudget.minBodyFontPt)
  const titlePt = slide.overrides?.titleFontPt ?? contract.recommendedTitlePt
  const bodyPt = slide.overrides?.bodyFontPt ?? contract.recommendedBodyPt

  if (titlePt < minTitlePt) {
    issues.push({
      severity: 'error',
      code: 'title_font_below_floor',
      message: `Slide "${slide.id}" title font (${titlePt}pt) is below floor (${minTitlePt}pt).`,
      slideId: slide.id,
      field: 'overrides.titleFontPt'
    })
  }
  if (bodyPt < minBodyPt) {
    issues.push({
      severity: 'error',
      code: 'body_font_below_floor',
      message: `Slide "${slide.id}" body font (${bodyPt}pt) is below floor (${minBodyPt}pt).`,
      slideId: slide.id,
      field: 'overrides.bodyFontPt'
    })
  }

  const titleLines = estimateLinesInBox(slide.title, 11.4, titlePt)
  if (titleLines > (slide.layout === 'cover' ? 3 : 2)) {
    issues.push({
      severity: 'error',
      code: 'title_text_overflow',
      message: `Slide "${slide.id}" title wraps to ~${titleLines} lines and overflows its header frame.`,
      slideId: slide.id,
      field: 'title'
    })
  }

  const bulletLimit = Math.min(spec.design.maxBulletsPerSlide, contract.maxBullets)
  const bullets = slide.bullets ?? []
  if (bullets.length > bulletLimit) {
    issues.push({
      severity: 'warning',
      code: 'too_many_bullets',
      message: `Slide "${slide.id}" has ${bullets.length} bullets (recommended max ${bulletLimit}).`,
      slideId: slide.id,
      field: 'bullets'
    })
  }
  const bodyHeightIn = slide.layout === 'kpi-grid' ? 1.85 : slide.layout === 'chart' ? 4.8 : 4.7
  const bodyWidthIn = slide.layout === 'chart' ? 3.8 : 11.5
  const effectiveBodyPt = Math.max(bodyPt, minBodyPt)
  const bulletRatio = estimateOverflowRatio(bullets, bodyWidthIn, bodyHeightIn, effectiveBodyPt)
  if (bulletRatio > 1.15) {
    issues.push({
      severity: 'error',
      code: 'text_overflow',
      message: `Slide "${slide.id}" bullet copy overflows its text box (${Math.round(bulletRatio * 100)}% of vertical capacity).`,
      slideId: slide.id,
      field: 'bullets'
    })
  }

  for (const [colName, col] of [
    ['leftColumn', slide.leftColumn],
    ['rightColumn', slide.rightColumn]
  ] as const) {
    if (!col) {
      continue
    }
    const ratio = estimateOverflowRatio(col.bullets, 5.4, 4.3, effectiveBodyPt)
    if (ratio > 1.15) {
      issues.push({
        severity: 'error',
        code: 'text_overflow',
        message: `Slide "${slide.id}" ${colName} overflows its column height (${Math.round(ratio * 100)}%).`,
        slideId: slide.id,
        field: colName
      })
    }
  }

  const words = countSlideWords(slide)
  const maxWords = Math.max(spec.design.maxWordsPerSlide, contract.maxWords)
  if (words > maxWords) {
    issues.push({
      severity: 'warning',
      code: 'slide_density_exceeded',
      message: `Slide "${slide.id}" has ~${words} words (density budget ${maxWords}).`,
      slideId: slide.id
    })
  }

  if (slide.chart) {
    for (const s of slide.chart.series) {
      if (s.values.length !== slide.chart.categories.length) {
        issues.push({
          severity: 'error',
          code: 'chart_series_length_mismatch',
          message: `Slide "${slide.id}" chart series "${s.name}" has ${s.values.length} values for ${slide.chart.categories.length} categories.`,
          slideId: slide.id,
          field: 'chart'
        })
      }
    }
  }

  if (slide.table) {
    const colCount = slide.table.headers.length
    if (slide.table.rows.some((r) => r.length !== colCount)) {
      issues.push({
        severity: 'error',
        code: 'ragged_table',
        message: `Slide "${slide.id}" table rows must each have ${colCount} cells.`,
        slideId: slide.id,
        field: 'table'
      })
    }
    if (slide.table.rows.length > 10) {
      issues.push({
        severity: 'warning',
        code: 'table_row_overflow',
        message: `Slide "${slide.id}" table has ${slide.table.rows.length} rows and may crowd the canvas.`,
        slideId: slide.id,
        field: 'table'
      })
    }
  }

  if (slide.media) {
    validateSafePresentationMedia(slide.media, slide.id, issues)
    const shown = slide.layout === 'summary' || (slide.layout === 'two-column' && !slide.rightColumn)
    if (!shown) {
      issues.push({
        severity: 'error',
        code: 'media_not_shown',
        message: `Slide "${slide.id}" has a picture, but layout "${slide.layout}"${slide.rightColumn ? ' with a rightColumn' : ''} has no place for it. Use layout "summary", or "two-column" without rightColumn.`,
        slideId: slide.id,
        field: 'media'
      })
    }
  }
}

/** Runs 0-Token deterministic preflight checks across layout, typography, contrast, safety & grounding. */
export function lintPresentationSpec(
  spec: PelagoPresentationSpec,
  groundingCtx: GroundingLintContext = {}
): PelagoPresentationLintReport {
  const issues: PelagoPresentationLintIssue[] = []
  const palette = resolvePresentationThemePreset(spec.themeId, spec.customTheme)
  const minContrast = spec.design.minContrastRatio

  const baseContrast = computeContrastRatio(palette.foreground, palette.background)
  if (baseContrast < minContrast) {
    issues.push({
      severity: 'error',
      code: 'low_contrast',
      message: `Theme foreground #${palette.foreground} on background #${palette.background} has contrast ${baseContrast.toFixed(2)}:1 (min ${minContrast}:1).`,
      field: 'customTheme'
    })
  }
  const surfaceContrast = computeContrastRatio(palette.foreground, palette.surface)
  if (surfaceContrast < minContrast) {
    issues.push({
      severity: 'error',
      code: 'low_surface_contrast',
      message: `Theme foreground #${palette.foreground} on surface #${palette.surface} has contrast ${surfaceContrast.toFixed(2)}:1 (min ${minContrast}:1).`,
      field: 'customTheme'
    })
  }

  const seenIds = new Set<string>()
  const seenTitles = new Map<string, string>()

  for (const slide of spec.slides) {
    if (seenIds.has(slide.id)) {
      issues.push({
        severity: 'error',
        code: 'duplicate_slide_id',
        message: `Duplicate slide id "${slide.id}".`,
        slideId: slide.id
      })
    }
    seenIds.add(slide.id)

    const trimmedTitle = slide.title.trim()
    if (!trimmedTitle) {
      issues.push({
        severity: 'error',
        code: 'empty_slide_title',
        message: `Slide "${slide.id}" has an empty title.`,
        slideId: slide.id,
        field: 'title'
      })
    } else {
      const key = trimmedTitle.toLowerCase()
      const prev = seenTitles.get(key)
      if (prev) {
        issues.push({
          severity: 'error',
          code: 'duplicate_slide_title',
          message: `Slide "${slide.id}" duplicates title "${trimmedTitle}" from slide "${prev}".`,
          slideId: slide.id,
          field: 'title'
        })
      } else {
        seenTitles.set(key, slide.id)
      }
    }

    if (slide.overrides?.background || slide.overrides?.foreground) {
      const bg = slide.overrides.background ?? palette.background
      const fg = slide.overrides.foreground ?? palette.foreground
      const ratio = computeContrastRatio(fg, bg)
      if (ratio < minContrast) {
        issues.push({
          severity: 'error',
          code: 'low_slide_contrast',
          message: `Slide "${slide.id}" override contrast #${fg} on #${bg} is ${ratio.toFixed(2)}:1 (min ${minContrast}:1).`,
          slideId: slide.id
        })
      }
    }

    lintSlideLayoutAndBounds(slide, spec, issues)
  }

  const grounding = lintPresentationGrounding(spec, groundingCtx, issues)
  const errors = issues.filter((i) => i.severity === 'error')
  const warnings = issues.filter((i) => i.severity === 'warning')
  return {
    valid: errors.length === 0,
    errors,
    warnings,
    checkedSlides: spec.slides.length,
    verifiedCitationCount: grounding.verifiedCitationCount,
    ungroundedNumberCount: grounding.ungroundedNumberCount
  }
}
