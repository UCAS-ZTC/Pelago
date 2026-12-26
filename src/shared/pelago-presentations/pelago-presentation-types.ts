// Layer 1 shared TypeScript contracts for Pelago Presentations, linting, QA & preview metadata.
import type {
  PelagoPresentationDensity,
  PelagoPresentationLayout,
  PelagoPresentationThemeId
} from './pelago-presentation-themes'

export const PELAGO_PRESENTATION_QA_PASSING_SCORE = 85
export const PELAGO_PRESENTATION_QA_BATCH_SIZE = 6
export const PELAGO_PRESENTATION_QA_BATCH_OVERLAP = 2
export const PELAGO_PRESENTATION_MAX_REPAIR_PASSES = 3

export type PelagoPresentationCitation = {
  claimText: string
  sourceLabel: string
  artifactId?: string
  spanId?: string
  lineStart?: number
  lineEnd?: number
  pageNumber?: number
  url?: string
}

export type PelagoPresentationKpiItem = {
  label: string
  value: string
  delta?: string
  detail?: string
  tone?: 'neutral' | 'positive' | 'warning' | 'negative'
}

export type PelagoPresentationChartSeries = {
  name: string
  values: number[]
  color?: string
}

export type PelagoPresentationChartSpec = {
  chartType: 'bar' | 'column' | 'line' | 'pie'
  title?: string
  categories: string[]
  series: PelagoPresentationChartSeries[]
  showLegend?: boolean
  showValues?: boolean
  valueAxisTitle?: string
}

export type PelagoPresentationTableSpec = {
  headers: string[]
  rows: string[][]
  highlightRows?: number[]
  caption?: string
}

export type PelagoPresentationTimelineItem = {
  date: string
  title: string
  detail?: string
}

export type PelagoPresentationQuoteSpec = {
  text: string
  attribution: string
  role?: string
}

export type PelagoPresentationMediaSpec = {
  kind: 'png' | 'svg'
  path?: string
  svg?: string
  altText: string
  caption?: string
}

export type PelagoPresentationColumnSpec = {
  heading?: string
  bullets: string[]
}

export type PelagoPresentationSlideOverrides = {
  titleFontPt?: number
  bodyFontPt?: number
  background?: string
  foreground?: string
  accent?: string
  compactSpacing?: boolean
}

export type PelagoPresentationSlideSpec = {
  id: string
  layout: PelagoPresentationLayout
  title: string
  subtitle?: string
  bullets?: string[]
  leftColumn?: PelagoPresentationColumnSpec
  rightColumn?: PelagoPresentationColumnSpec
  kpis?: PelagoPresentationKpiItem[]
  chart?: PelagoPresentationChartSpec
  table?: PelagoPresentationTableSpec
  timeline?: PelagoPresentationTimelineItem[]
  quote?: PelagoPresentationQuoteSpec
  media?: PelagoPresentationMediaSpec
  speakerNotes?: string
  citations: PelagoPresentationCitation[]
  overrides?: PelagoPresentationSlideOverrides
}

export type PelagoPresentationDesignContract = {
  density: PelagoPresentationDensity
  minTitleFontPt: number
  minBodyFontPt: number
  minContrastRatio: number
  maxBulletsPerSlide: number
  maxWordsPerSlide: number
  requireCitations: boolean
}

export type PelagoPresentationCustomTheme = {
  headFontFace?: string
  bodyFontFace?: string
  background?: string
  surface?: string
  border?: string
  foreground?: string
  muted?: string
  accent?: string
  accentSoft?: string
}

export type PelagoPresentationSpec = {
  version: 1
  revision: number
  title: string
  subtitle?: string
  author: string
  company?: string
  themeId: PelagoPresentationThemeId
  customTheme?: PelagoPresentationCustomTheme
  aspectRatio: '16:9' | '4:3'
  design: PelagoPresentationDesignContract
  slides: PelagoPresentationSlideSpec[]
}

export type PelagoPresentationLintSeverity = 'error' | 'warning'

export type PelagoPresentationLintIssue = {
  severity: PelagoPresentationLintSeverity
  code: string
  message: string
  slideId?: string
  field?: string
}

export type PelagoPresentationLintReport = {
  valid: boolean
  errors: PelagoPresentationLintIssue[]
  warnings: PelagoPresentationLintIssue[]
  checkedSlides: number
  verifiedCitationCount: number
  ungroundedNumberCount: number
}

export type PelagoPresentationVisualIssueCategory =
  | 'clipping'
  | 'overlap'
  | 'legibility'
  | 'hierarchy'
  | 'contrast'
  | 'chart-legibility'
  | 'consistency'
  | 'factual-risk'
  | 'review-integrity'

export type PelagoPresentationVisualIssue = {
  severity: 'blocker' | 'major' | 'minor'
  category: PelagoPresentationVisualIssueCategory
  description: string
  suggestedRepair: string
  slideId?: string
}

export type PelagoPresentationSlideQaScore = {
  slideId: string
  score: number
  passed: boolean
  skipped?: boolean
  issues: PelagoPresentationVisualIssue[]
  strengths: string[]
}

export type PelagoPresentationRendererStatusKind =
  | 'ready'
  | 'libreoffice_unavailable'
  | 'pdf_rasterizer_unavailable'
  | 'render_failed'
  | 'skipped'

export type PelagoPresentationQaScorecard = {
  status: 'passed' | 'failed' | 'degraded'
  passingScore: number
  overallScore: number | null
  modelLabel?: string
  passesCompleted: number
  repairAppliedCount: number
  rendererStatus: PelagoPresentationRendererStatusKind
  degradedReason?: string
  slides: PelagoPresentationSlideQaScore[]
  deckIssues: PelagoPresentationVisualIssue[]
}

export type PelagoPresentationSlideSummary = {
  slideNumber: number
  slideId: string
  layout: string
  title: string
  citationCount: number
  hasChart: boolean
  hasTable: boolean
  hasNotes: boolean
}

export type PelagoPresentationPreviewMetadata = {
  filePath: string
  displayPath: string
  sha256: string
  byteLength: number
  slideCount: number
  themeId: string
  title: string
  groundedCitationCount: number
  preflightValid: boolean
  preflightErrorCount: number
  preflightWarningCount: number
  qaScorecard: PelagoPresentationQaScorecard
  slidesSummary: PelagoPresentationSlideSummary[]
  generatedAt: number
}
