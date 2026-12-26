// Layer 4 bounded auto-repair engine: feeds slide-specific QA defects back into the deck spec cleanly.
import {
  getPresentationLayoutContract,
  PELAGO_PRESENTATION_THEME_PRESETS
} from '../../shared/pelago-presentations/pelago-presentation-themes'
import type {
  PelagoPresentationQaScorecard,
  PelagoPresentationSlideQaScore,
  PelagoPresentationSlideSpec,
  PelagoPresentationSpec
} from '../../shared/pelago-presentations/pelago-presentation-types'

function condenseText(text: string, maxChars: number): string {
  const clean = text.trim()
  if (clean.length <= maxChars) {
    return clean
  }
  const cut = clean.slice(0, Math.max(16, maxChars - 1)).trimEnd()
  return `${cut}\u2026`
}

function repairSingleSlide(
  slide: PelagoPresentationSlideSpec,
  review: PelagoPresentationSlideQaScore,
  spec: PelagoPresentationSpec
): { slide: PelagoPresentationSlideSpec; changed: boolean } {
  if (review.passed) {
    return { slide, changed: false }
  }
  const contract = getPresentationLayoutContract(slide.layout)
  const next: PelagoPresentationSlideSpec = {
    ...slide,
    overrides: { ...slide.overrides }
  }
  let changed = false

  const categories = new Set(review.issues.map((i) => i.category))
  const minBody = spec.design.minBodyFontPt
  const minTitle = spec.design.minTitleFontPt

  if (categories.has('clipping') || categories.has('overlap') || categories.has('legibility')) {
    const currentBody = next.overrides!.bodyFontPt ?? contract.recommendedBodyPt
    const targetBody = Math.max(minBody, currentBody - 2)
    if (targetBody < currentBody) {
      next.overrides!.bodyFontPt = targetBody
      changed = true
    }
    const currentTitle = next.overrides!.titleFontPt ?? contract.recommendedTitlePt
    const targetTitle = Math.max(minTitle, currentTitle - 2)
    if (targetTitle < currentTitle) {
      next.overrides!.titleFontPt = targetTitle
      changed = true
    }
    if (!next.overrides!.compactSpacing) {
      next.overrides!.compactSpacing = true
      changed = true
    }
    if (next.bullets && next.bullets.length > 0) {
      const maxBullets = Math.min(spec.design.maxBulletsPerSlide, Math.max(3, next.bullets.length - 1))
      const trimmed = next.bullets.slice(0, maxBullets).map((b) => condenseText(b, 110))
      if (trimmed.length !== next.bullets.length || trimmed.some((b, i) => b !== next.bullets![i])) {
        next.bullets = trimmed
        changed = true
      }
    }
    if (next.leftColumn?.bullets.length) {
      const trimmed = next.leftColumn.bullets.slice(0, 5).map((b) => condenseText(b, 95))
      next.leftColumn = { ...next.leftColumn, bullets: trimmed }
      changed = true
    }
    if (next.rightColumn?.bullets.length) {
      const trimmed = next.rightColumn.bullets.slice(0, 5).map((b) => condenseText(b, 95))
      next.rightColumn = { ...next.rightColumn, bullets: trimmed }
      changed = true
    }
  }

  if (categories.has('contrast')) {
    const preset = PELAGO_PRESENTATION_THEME_PRESETS[spec.themeId]
    next.overrides!.background = preset.background
    next.overrides!.foreground = preset.foreground
    next.overrides!.accent = preset.accent
    changed = true
  }

  if (categories.has('hierarchy')) {
    const bodyPt = next.overrides!.bodyFontPt ?? contract.recommendedBodyPt
    const desiredTitle = Math.min(44, Math.max(minTitle, bodyPt + 12))
    if (next.overrides!.titleFontPt !== desiredTitle) {
      next.overrides!.titleFontPt = desiredTitle
      changed = true
    }
  }

  if (categories.has('chart-legibility') && next.chart) {
    next.chart = {
      ...next.chart,
      showLegend: true,
      showValues: next.chart.categories.length <= 6
    }
    changed = true
  }

  // Always bump compact spacing on any unpassed slide with concrete issues so the next pass meaningfully adapts.
  if (!changed && review.issues.length > 0 && !review.skipped) {
    next.overrides!.compactSpacing = true
    changed = true
  }

  return { slide: next, changed }
}

/** Applies slide-specific Visual QA repair directives onto the presentation spec and increments revision. */
export function applyVisualQaRepairsToSpec(
  spec: PelagoPresentationSpec,
  scorecard: PelagoPresentationQaScorecard
): { spec: PelagoPresentationSpec; repairedSlideIds: string[] } {
  const byId = new Map(scorecard.slides.map((s) => [s.slideId, s]))
  const repairedSlideIds: string[] = []
  const nextSlides = spec.slides.map((slide) => {
    const review = byId.get(slide.id)
    if (!review || review.passed) {
      return slide
    }
    const { slide: repaired, changed } = repairSingleSlide(slide, review, spec)
    if (changed) {
      repairedSlideIds.push(slide.id)
    }
    return repaired
  })

  return {
    spec: {
      ...spec,
      revision: spec.revision + 1,
      slides: nextSlides
    },
    repairedSlideIds
  }
}
