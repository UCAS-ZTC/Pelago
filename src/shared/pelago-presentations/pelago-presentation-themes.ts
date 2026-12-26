// Executive visual design themes, typography hierarchy & layout contracts for Pelago Presentations (Layer 1).

export const PELAGO_PRESENTATION_THEME_IDS = [
  'nebula-aura-light',
  'nebula-aura-dark',
  'corporate-clean'
] as const
export type PelagoPresentationThemeId = (typeof PELAGO_PRESENTATION_THEME_IDS)[number]

export const PELAGO_PRESENTATION_LAYOUTS = [
  'cover',
  'agenda',
  'kpi-grid',
  'two-column',
  'chart',
  'table',
  'timeline',
  'quote',
  'summary'
] as const
export type PelagoPresentationLayout = (typeof PELAGO_PRESENTATION_LAYOUTS)[number]

export const PELAGO_PRESENTATION_DENSITIES = ['airy', 'balanced', 'dense'] as const
export type PelagoPresentationDensity = (typeof PELAGO_PRESENTATION_DENSITIES)[number]

export type PelagoPresentationThemePalette = {
  id: PelagoPresentationThemeId
  name: string
  headFontFace: string
  bodyFontFace: string
  background: string
  surface: string
  border: string
  foreground: string
  muted: string
  accent: string
  accentSoft: string
  success: string
  warning: string
  danger: string
  chartPalette: readonly string[]
}

export type PelagoPresentationLayoutZone = {
  id: string
  x: number
  y: number
  w: number
  h: number
}

export type PelagoPresentationLayoutContract = {
  layout: PelagoPresentationLayout
  description: string
  maxBullets: number
  maxWords: number
  recommendedTitlePt: number
  recommendedBodyPt: number
  requiresCitation: boolean
  zones: readonly PelagoPresentationLayoutZone[]
}

export type PelagoPresentationDensityBudget = {
  maxBulletsPerSlide: number
  maxWordsPerSlide: number
  minTitleFontPt: number
  minBodyFontPt: number
  minCaptionFontPt: number
  minContrastRatio: number
}

export const PELAGO_SLIDE_DIMENSIONS = {
  '16:9': { widthIn: 13.333, heightIn: 7.5 },
  '4:3': { widthIn: 10, heightIn: 7.5 }
} as const

export const PELAGO_DENSITY_BUDGETS: Readonly<
  Record<PelagoPresentationDensity, PelagoPresentationDensityBudget>
> = {
  airy: {
    maxBulletsPerSlide: 4,
    maxWordsPerSlide: 95,
    minTitleFontPt: 26,
    minBodyFontPt: 15,
    minCaptionFontPt: 10,
    minContrastRatio: 4.5
  },
  balanced: {
    maxBulletsPerSlide: 6,
    maxWordsPerSlide: 140,
    minTitleFontPt: 24,
    minBodyFontPt: 14,
    minCaptionFontPt: 10,
    minContrastRatio: 4.5
  },
  dense: {
    maxBulletsPerSlide: 8,
    maxWordsPerSlide: 195,
    minTitleFontPt: 22,
    minBodyFontPt: 12,
    minCaptionFontPt: 9,
    minContrastRatio: 4.5
  }
}

export const PELAGO_PRESENTATION_THEME_PRESETS: Readonly<
  Record<PelagoPresentationThemeId, PelagoPresentationThemePalette>
> = {
  'nebula-aura-light': {
    id: 'nebula-aura-light',
    name: 'Nebula Aura Executive Light',
    headFontFace: 'Aptos Display',
    bodyFontFace: 'Aptos',
    background: 'F4F3FA',
    surface: 'FFFFFF',
    border: 'DFDBF2',
    foreground: '18162B',
    muted: '5B5675',
    accent: '5B4BDB',
    accentSoft: 'ECE9FD',
    success: '15803D',
    warning: 'B45309',
    danger: 'B91C1C',
    chartPalette: ['5B4BDB', '0EA5E9', '10B981', 'F59E0B', 'EC4899', '6366F1']
  },
  'nebula-aura-dark': {
    id: 'nebula-aura-dark',
    name: 'Nebula Aura Executive Violet',
    headFontFace: 'Aptos Display',
    bodyFontFace: 'Aptos',
    background: '151123',
    surface: '211B36',
    border: '362D57',
    foreground: 'F5F3FF',
    muted: 'B6AFD4',
    accent: 'A78BFA',
    accentSoft: '2E254D',
    success: '4ADE80',
    warning: 'FBBF24',
    danger: 'F87171',
    chartPalette: ['A78BFA', '38BDF8', '34D399', 'FBBF24', 'F472B6', '818CF8']
  },
  'corporate-clean': {
    id: 'corporate-clean',
    name: 'Corporate Clean',
    headFontFace: 'Aptos Display',
    bodyFontFace: 'Aptos',
    background: 'FFFFFF',
    surface: 'F8FAFC',
    border: 'CBD5E1',
    foreground: '172033',
    muted: '475569',
    accent: '1D4ED8',
    accentSoft: 'EFF6FF',
    success: '15803D',
    warning: 'B45309',
    danger: 'B91C1C',
    chartPalette: ['1D4ED8', '0284C7', '0F766E', 'D97706', '7C3AED', '334155']
  }
}

export const PELAGO_PRESENTATION_LAYOUT_CATALOG: Readonly<
  Record<PelagoPresentationLayout, PelagoPresentationLayoutContract>
> = {
  cover: {
    layout: 'cover',
    description: 'Executive hero title slide with crisp framing and subtle accent rule',
    maxBullets: 3,
    maxWords: 55,
    recommendedTitlePt: 40,
    recommendedBodyPt: 18,
    requiresCitation: false,
    zones: [
      { id: 'title', x: 0.9, y: 1.9, w: 11.4, h: 1.8 },
      { id: 'subtitle', x: 0.9, y: 3.9, w: 10.2, h: 1 },
      { id: 'meta', x: 0.9, y: 5.5, w: 8.5, h: 0.6 }
    ]
  },
  agenda: {
    layout: 'agenda',
    description: 'Structured numbered outline of key presentation sections',
    maxBullets: 7,
    maxWords: 110,
    recommendedTitlePt: 30,
    recommendedBodyPt: 17,
    requiresCitation: false,
    zones: [
      { id: 'title', x: 0.75, y: 0.55, w: 11.8, h: 0.8 },
      { id: 'body', x: 0.75, y: 1.65, w: 11.8, h: 4.8 }
    ]
  },
  'kpi-grid': {
    layout: 'kpi-grid',
    description: '2 to 4 executive metric cards with delta indicators and supporting takeaways',
    maxBullets: 4,
    maxWords: 120,
    recommendedTitlePt: 28,
    recommendedBodyPt: 15,
    requiresCitation: true,
    zones: [
      { id: 'title', x: 0.75, y: 0.5, w: 11.8, h: 0.75 },
      { id: 'kpis', x: 0.75, y: 1.5, w: 11.8, h: 2.8 },
      { id: 'body', x: 0.75, y: 4.55, w: 11.8, h: 1.95 }
    ]
  },
  'two-column': {
    layout: 'two-column',
    description: 'Balanced two-column comparison or narrative + visual split',
    maxBullets: 8,
    maxWords: 150,
    recommendedTitlePt: 28,
    recommendedBodyPt: 15,
    requiresCitation: true,
    zones: [
      { id: 'title', x: 0.75, y: 0.5, w: 11.8, h: 0.75 },
      { id: 'left', x: 0.75, y: 1.55, w: 5.65, h: 4.95 },
      { id: 'right', x: 6.9, y: 1.55, w: 5.65, h: 4.95 }
    ]
  },
  chart: {
    layout: 'chart',
    description: 'Native editable chart paired with concise executive insights',
    maxBullets: 5,
    maxWords: 120,
    recommendedTitlePt: 28,
    recommendedBodyPt: 15,
    requiresCitation: true,
    zones: [
      { id: 'title', x: 0.75, y: 0.5, w: 11.8, h: 0.75 },
      { id: 'chart', x: 0.75, y: 1.5, w: 7.7, h: 4.95 },
      { id: 'insights', x: 8.75, y: 1.5, w: 3.85, h: 4.95 }
    ]
  },
  table: {
    layout: 'table',
    description: 'Native PowerPoint data table with highlighted rows and takeaway callout',
    maxBullets: 3,
    maxWords: 165,
    recommendedTitlePt: 28,
    recommendedBodyPt: 14,
    requiresCitation: true,
    zones: [
      { id: 'title', x: 0.75, y: 0.5, w: 11.8, h: 0.75 },
      { id: 'table', x: 0.75, y: 1.5, w: 11.8, h: 4.4 },
      { id: 'notes', x: 0.75, y: 6, w: 11.8, h: 0.65 }
    ]
  },
  timeline: {
    layout: 'timeline',
    description: 'Horizontal milestone progression with dates, titles, and outcomes',
    maxBullets: 5,
    maxWords: 130,
    recommendedTitlePt: 28,
    recommendedBodyPt: 14,
    requiresCitation: true,
    zones: [
      { id: 'title', x: 0.75, y: 0.5, w: 11.8, h: 0.75 },
      { id: 'timeline', x: 0.75, y: 1.75, w: 11.8, h: 4.6 }
    ]
  },
  quote: {
    layout: 'quote',
    description: 'High-impact featured quotation or key customer / executive statement',
    maxBullets: 2,
    maxWords: 80,
    recommendedTitlePt: 26,
    recommendedBodyPt: 22,
    requiresCitation: true,
    zones: [
      { id: 'title', x: 0.85, y: 0.6, w: 11.6, h: 0.65 },
      { id: 'quote', x: 1.1, y: 1.9, w: 11.1, h: 3.4 },
      { id: 'attribution', x: 1.1, y: 5.5, w: 11.1, h: 0.7 }
    ]
  },
  summary: {
    layout: 'summary',
    description: 'Executive synthesis with prioritized decisions and next actions',
    maxBullets: 6,
    maxWords: 135,
    recommendedTitlePt: 28,
    recommendedBodyPt: 16,
    requiresCitation: true,
    zones: [
      { id: 'title', x: 0.75, y: 0.5, w: 11.8, h: 0.75 },
      { id: 'body', x: 0.75, y: 1.6, w: 11.8, h: 4.9 }
    ]
  }
}

export function resolvePresentationThemePreset(
  themeId: PelagoPresentationThemeId,
  overrides?: Partial<Omit<PelagoPresentationThemePalette, 'id' | 'name'>>
): PelagoPresentationThemePalette {
  const base = PELAGO_PRESENTATION_THEME_PRESETS[themeId]
  if (!overrides) {
    return base
  }
  return {
    ...base,
    ...overrides,
    chartPalette: overrides.chartPalette?.length ? overrides.chartPalette : base.chartPalette
  }
}

export function getPresentationLayoutContract(
  layout: PelagoPresentationLayout
): PelagoPresentationLayoutContract {
  return PELAGO_PRESENTATION_LAYOUT_CATALOG[layout]
}
