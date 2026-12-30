// What the real PowerPoint asks of a deck and LibreOffice forgives (postmortem/20261229-powerpoint-called-our-decks-damaged.md).
import { posix } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PelagoPresentationSpecSchema } from '../../shared/pelago-presentations/pelago-presentation-schema'
import { openOoxmlZipArchive, type OoxmlZipReader } from '../pelago-grounding/pelago-ooxml-zip'
import { lintPresentationSpec } from './pelago-presentation-linter'
import { compilePresentationToPptxBuffer } from './pelago-pptx-package-builder'
import {
  fitPictureInRect,
  loadSlidePicture,
  readSvgSize,
  type ResolvedSlideMediaAsset
} from './pelago-pptx-slide-picture'

/** The smallest JPG a reader takes: start, one frame header with the size, end. */
function jpg(width: number, height: number): Buffer {
  const size = [height >> 8, height & 255, width >> 8, width & 255]
  return Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, ...size, 1, 1, 0x11, 0, 0xff, 0xd9])
}

const chart = (chartType: string) => ({
  layout: 'chart',
  title: chartType,
  chart: { chartType, categories: ['a', 'b'], series: [{ name: 'n', values: [1, 2] }] }
})
const SLIDES = [
  { layout: 'cover', title: 'Cover' },
  { layout: 'kpi-grid', title: 'Numbers', kpis: [{ label: 'a', value: '1' }], speakerNotes: 'Say this.' },
  ...['bar', 'column', 'line', 'pie'].map(chart),
  { layout: 'table', title: 'Table', table: { headers: ['a'], rows: [['1']] } },
  {
    layout: 'summary',
    title: 'Photo',
    bullets: ['x'],
    media: { kind: 'jpg', path: 'shop.jpg', altText: 'The shop', caption: 'Our shop' }
  }
]

function deck(slides: readonly object[] = SLIDES) {
  const spec = PelagoPresentationSpecSchema.parse({
    title: 'Deck',
    themeId: 'corporate-clean',
    design: { requireCitations: false },
    slides: slides.map((slide, i) => ({ citations: [], ...slide, id: `s${i + 1}` }))
  })
  const media = new Map<string, ResolvedSlideMediaAsset>(
    spec.slides
      .filter((slide) => slide.media)
      .map((slide) => [slide.id, loadSlidePicture(jpg(600, 900), 'shop.jpg', 'The shop')])
  )
  const zip = openOoxmlZipArchive(compilePresentationToPptxBuffer(spec, media).buffer, 'deck.pptx')
  return { spec, zip }
}

function relations(zip: OoxmlZipReader): { owner: string; type: string; target: string }[] {
  return zip.listEntries()
    .filter((name) => name.endsWith('.rels') && name !== '_rels/.rels')
    .flatMap((name) => {
      const owner = name.replace('_rels/', '').replace(/\.rels$/, '')
      return [...zip.readXmlEntry(name)!.matchAll(/Type="([^"]+)" Target="([^"]+)"/g)].map((m) => ({
        owner,
        type: m[1]!.split('/').pop()!,
        target: posix.join(posix.dirname(owner), m[2]!)
      }))
    })
}

describe('decks the real PowerPoint opens', () => {
  it('gives every master a theme part of its own', () => {
    const { zip } = deck()
    const themes = relations(zip).filter((r) => r.type === 'theme' && r.owner.includes('Masters/'))
    expect(themes.map((r) => r.owner).sort()).toEqual([
      'ppt/notesMasters/notesMaster1.xml',
      'ppt/slideMasters/slideMaster1.xml'
    ])
    expect(new Set(themes.map((r) => r.target)).size).toBe(2)
  })

  it('names a kind for every part, and no part or target is missing', () => {
    const { zip } = deck()
    const types = zip.readXmlEntry('[Content_Types].xml')!
    const named = [...types.matchAll(/PartName="\/([^"]+)"/g)].map((m) => m[1]!)
    expect(named.filter((name) => !zip.hasEntry(name))).toEqual([])
    expect(relations(zip).filter((r) => !zip.hasEntry(r.target))).toEqual([])
    const defaults = [...types.matchAll(/Default Extension="([^"]+)"/g)].map((m) => m[1]!)
    const loose = zip.listEntries().filter(
      (name) =>
        name !== '[Content_Types].xml' &&
        !named.includes(name) &&
        (name.endsWith('.xml') || !defaults.includes(name.split('.').pop()!))
    )
    expect(loose).toEqual([])
  })
})

describe('pictures on slides', () => {
  it('stores a photo as what it is, keeps its proportion and shows its caption', () => {
    const { spec, zip } = deck()
    expect(zip.hasEntry('ppt/media/media1.jpeg')).toBe(true)
    const xml = zip.readXmlEntry(`ppt/slides/slide${spec.slides.length}.xml`)!
    const [, cx, cy] = /<p:pic>.*?<a:ext cx="(\d+)" cy="(\d+)"/.exec(xml)!
    expect(Number(cx) / Number(cy)).toBeCloseTo(600 / 900, 3)
    expect(xml).toContain('Our shop')
  })

  it('fits wide and tall pictures into their place, in the middle', () => {
    const place = { x: 1, y: 2, w: 4, h: 4 }
    expect(fitPictureInRect(place, { width: 200, height: 100 })).toEqual({ x: 1, y: 3, w: 4, h: 2 })
    expect(fitPictureInRect(place, { width: 100, height: 200 })).toEqual({ x: 2, y: 2, w: 2, h: 4 })
    expect(fitPictureInRect(place, undefined)).toEqual(place)
  })

  it('reads the proportion of a drawing', () => {
    expect(readSvgSize('<svg viewBox="0 0 100 60"/>')).toEqual({ width: 100, height: 60 })
    expect(readSvgSize('<svg width="30px" height="20px" viewBox="0 0 9 9"/>')).toEqual({ width: 30, height: 20 })
    expect(readSvgSize('<svg width="100%" height="100%" viewBox="0,0,8,4"/>')).toEqual({ width: 8, height: 4 })
    expect(readSvgSize('<svg/>')).toBeUndefined()
  })

  it('says so when a layout has no place for the picture', () => {
    const media = { kind: 'png', path: 'a.png', altText: 'x' }
    const codes = (slide: object) =>
      lintPresentationSpec(deck([slide]).spec).errors.map((issue) => issue.code)
    expect(codes({ layout: 'agenda', title: 'A', bullets: ['x'], media })).toContain('media_not_shown')
    expect(codes({ layout: 'two-column', title: 'A', leftColumn: { bullets: ['x'] }, media })).not.toContain('media_not_shown')
    expect(codes({ layout: 'summary', title: 'A', bullets: ['x'], media })).not.toContain('media_not_shown')
  })
})
