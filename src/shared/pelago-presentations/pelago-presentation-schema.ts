// Lazy Zod v4 schema for Pelago Presentations deck specifications (Layer 1).
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  PELAGO_PRESENTATION_DENSITIES,
  PELAGO_PRESENTATION_LAYOUTS,
  PELAGO_PRESENTATION_THEME_IDS
} from './pelago-presentation-themes'

export * from './pelago-presentation-types'

const HEX6_RE = /^[0-9A-Fa-f]{6}$/

export const PelagoPresentationSpecSchema = lazyZodSchema(() => {
  const hex6 = z
    .string()
    .trim()
    .transform((v) => v.replace(/^#/, '').toUpperCase())
    .refine((v) => HEX6_RE.test(v), 'Expected 6-digit hex color without #')

  const citationSchema = z.object({
    claimText: z.string().trim().min(1).max(600),
    sourceLabel: z.string().trim().min(1).max(200),
    artifactId: z.string().trim().min(1).max(120).optional(),
    spanId: z.string().trim().min(1).max(64).optional(),
    lineStart: z.number().int().positive().optional(),
    lineEnd: z.number().int().positive().optional(),
    pageNumber: z.number().int().positive().optional(),
    url: z.string().trim().max(1_024).optional()
  })

  const kpiSchema = z.object({
    label: z.string().trim().min(1).max(80),
    value: z.string().trim().min(1).max(40),
    delta: z.string().trim().max(40).optional(),
    detail: z.string().trim().max(140).optional(),
    tone: z.enum(['neutral', 'positive', 'warning', 'negative']).optional()
  })

  const chartSchema = z.object({
    chartType: z.enum(['bar', 'column', 'line', 'pie']),
    title: z.string().trim().max(120).optional(),
    categories: z.array(z.string().trim().min(1).max(60)).min(1).max(24),
    series: z
      .array(
        z.object({
          name: z.string().trim().min(1).max(60),
          values: z.array(z.number().finite()).min(1).max(24),
          color: hex6.optional()
        })
      )
      .min(1)
      .max(8),
    showLegend: z.boolean().optional(),
    showValues: z.boolean().optional(),
    valueAxisTitle: z.string().trim().max(80).optional()
  })

  const tableSchema = z.object({
    headers: z.array(z.string().trim().min(1).max(80)).min(1).max(10),
    rows: z.array(z.array(z.string().max(180)).min(1).max(10)).min(1).max(20),
    highlightRows: z.array(z.number().int().nonnegative()).max(10).optional(),
    caption: z.string().trim().max(160).optional()
  })

  const timelineSchema = z.object({
    date: z.string().trim().min(1).max(40),
    title: z.string().trim().min(1).max(80),
    detail: z.string().trim().max(160).optional()
  })

  const quoteSchema = z.object({
    text: z.string().trim().min(1).max(500),
    attribution: z.string().trim().min(1).max(120),
    role: z.string().trim().max(120).optional()
  })

  const mediaSchema = z.object({
    // A photo is a picture file like a PNG; its content decides how it is stored.
    kind: z.preprocess(
      (value) =>
        typeof value === 'string' && /^(?:jpe?g|image|photo|picture)$/i.test(value) ? 'png' : value,
      z.enum(['png', 'svg'])
    ),
    path: z.string().trim().min(1).max(512).optional(),
    svg: z.string().min(1).max(512_000).optional(),
    altText: z.string().trim().min(1).max(240),
    caption: z.string().trim().max(160).optional()
  })

  const colSchema = z.object({
    heading: z.string().trim().max(100).optional(),
    bullets: z.array(z.string().trim().min(1).max(280)).max(12)
  })

  const overridesSchema = z.object({
    titleFontPt: z.number().min(10).max(72).optional(),
    bodyFontPt: z.number().min(8).max(48).optional(),
    background: hex6.optional(),
    foreground: hex6.optional(),
    accent: hex6.optional(),
    compactSpacing: z.boolean().optional()
  })

  const slideSchema = z.object({
    id: z.string().trim().min(1).max(80),
    layout: z.enum(PELAGO_PRESENTATION_LAYOUTS),
    title: z.string().max(240),
    subtitle: z.string().max(300).optional(),
    bullets: z.array(z.string().max(320)).max(20).optional(),
    leftColumn: colSchema.optional(),
    rightColumn: colSchema.optional(),
    kpis: z.array(kpiSchema).max(6).optional(),
    chart: chartSchema.optional(),
    table: tableSchema.optional(),
    timeline: z.array(timelineSchema).max(8).optional(),
    quote: quoteSchema.optional(),
    media: mediaSchema.optional(),
    speakerNotes: z.string().max(4_000).optional(),
    citations: z.array(citationSchema).max(30).default([]),
    overrides: overridesSchema.optional()
  })

  const designSchema = z
    .object({
      density: z.enum(PELAGO_PRESENTATION_DENSITIES).default('balanced'),
      minTitleFontPt: z.number().min(16).max(60).default(24),
      minBodyFontPt: z.number().min(10).max(32).default(14),
      minContrastRatio: z.number().min(3).max(12).default(4.5),
      maxBulletsPerSlide: z.number().int().min(2).max(12).default(6),
      maxWordsPerSlide: z.number().int().min(40).max(300).default(150),
      requireCitations: z.boolean().default(true)
    })
    .default({
      density: 'balanced',
      minTitleFontPt: 24,
      minBodyFontPt: 14,
      minContrastRatio: 4.5,
      maxBulletsPerSlide: 6,
      maxWordsPerSlide: 150,
      requireCitations: true
    })

  return z.object({
    version: z.literal(1).default(1),
    revision: z.number().int().nonnegative().default(1),
    title: z.string().trim().min(1).max(200),
    subtitle: z.string().trim().max(300).optional(),
    author: z.string().trim().max(120).default('Pelago'),
    company: z.string().trim().max(120).optional(),
    themeId: z.enum(PELAGO_PRESENTATION_THEME_IDS).default('nebula-aura-light'),
    customTheme: z
      .object({
        headFontFace: z.string().trim().min(1).max(80).optional(),
        bodyFontFace: z.string().trim().min(1).max(80).optional(),
        background: hex6.optional(),
        surface: hex6.optional(),
        border: hex6.optional(),
        foreground: hex6.optional(),
        muted: hex6.optional(),
        accent: hex6.optional(),
        accentSoft: hex6.optional()
      })
      .optional(),
    aspectRatio: z.enum(['16:9', '4:3']).default('16:9'),
    design: designSchema,
    slides: z.array(slideSchema).min(1).max(60)
  })
})
