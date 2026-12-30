// What the real PowerPoint asks of a deck and LibreOffice forgives (postmortem/20261229-powerpoint-called-our-decks-damaged.md).
import { posix } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PelagoPresentationSpecSchema } from '../../shared/pelago-presentations/pelago-presentation-schema'
import { openOoxmlZipArchive, type OoxmlZipReader } from '../pelago-grounding/pelago-ooxml-zip'
import { extractPptxGroundingSource } from '../pelago-grounding/pelago-pptx-source-parser'
import { assertOfficeOoxmlConformance } from '../pelago-office-files/office-test-package'
import { buildOoxmlZipBuffer } from './pelago-ooxml-zip-writer'
import { editPptxBytes } from './pelago-pptx-editor'
import { lintPresentationSpec } from './pelago-presentation-linter'
import { compilePresentationToPptxBuffer } from './pelago-pptx-package-builder'
import { inspectPptxBufferMetadata } from './pelago-presentation-pipeline'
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
  const { buffer } = compilePresentationToPptxBuffer(spec, media)
  return { spec, buffer, zip: openOoxmlZipArchive(buffer, 'deck.pptx') }
}

function deckBytes(slides?: readonly object[]): Buffer {
  return deck(slides).buffer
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
    const { buffer, zip } = deck()
    assertOfficeOoxmlConformance(buffer)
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

/** The same deck as an earlier Pelago wrote it: one theme for both masters, "2 / 8" as plain text. */
function oldDeck(): Buffer {
  const { zip, spec } = deck()
  const entries = zip
    .listEntries()
    .filter((path) => path !== 'ppt/theme/theme2.xml')
    .map((path) => {
      let data: Uint8Array | string = zip.readEntryBytes(path)!
      if (path.endsWith('.xml') || path.endsWith('.rels')) {
        data = zip
          .readXmlEntry(path)!
          .replace('theme2.xml"/></Relationships>', 'theme1.xml"/></Relationships>')
          .replace(/<Override PartName="\/ppt\/theme\/theme2.xml"[^>]*>/, '')
          .replace(/<a:fld [^>]*>(.*?<a:t>\d+)(<\/a:t>)<\/a:fld>/, `<a:r>$1 / ${spec.slides.length}$2</a:r>`)
      }
      return { path, data }
    })
  return buildOoxmlZipBuffer(entries)
}

describe('decks that are changed', () => {
  const themesOf = (bytes: Uint8Array) =>
    relations(openOoxmlZipArchive(bytes, 'x.pptx'))
      .filter((r) => r.type === 'theme' && r.owner.includes('Masters/'))
      .map((r) => r.target)

  it('mends a deck of an earlier version with the first change', () => {
    const old = oldDeck()
    expect(new Set(themesOf(old)).size).toBe(1)
    const edited = editPptxBytes(old, [{ kind: 'set_title', slide: 1, set_title: 'New' }]).bytes
    assertOfficeOoxmlConformance(edited)
    expect(new Set(themesOf(edited)).size).toBe(2)
    expect(openOoxmlZipArchive(edited, 'x').readXmlEntry('[Content_Types].xml')).toContain('/ppt/theme/theme2.xml')
  })

  it('keeps the page numbers right when slides are copied, removed and moved', () => {
    const numbers = (bytes: Uint8Array) =>
      [...extractPptxGroundingSource(bytes, 'x.pptx').text.matchAll(/^(\d+(?: \/ \d+)?)$/gm)].map((m) => m[1])
    const changes = [
      { kind: 'duplicate_slide' as const, duplicate_slide: 2 },
      { kind: 'delete_slide' as const, delete_slide: 1 },
      { kind: 'delete_slide' as const, delete_slide: 3 }
    ]
    expect(numbers(editPptxBytes(oldDeck(), changes).bytes)).toEqual(
      expect.arrayContaining(['1 / 7', '2 / 7', '7 / 7'])
    )
    const zip = openOoxmlZipArchive(
      editPptxBytes(deckBytes(), [{ kind: 'move_slide', move_slide: 1, to: 2 }]).bytes,
      'x'
    )
    expect(zip.readXmlEntry('ppt/slides/slide1.xml')).toMatch(/type="slidenum".*<a:t>2<\/a:t>/)
  })

  it('leaves the lines of a list that stay as they are, with the red word in them', () => {
    const { zip } = deck([{ layout: 'summary', title: 'Year', bullets: ['Sold 1348 cups', 'Busy weekends'] }])
    const red = '<a:r><a:rPr b="1"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:rPr><a:t>Sold</a:t></a:r>'
    const path = 'ppt/slides/slide1.xml'
    const xml = zip.readXmlEntry(path)!
    const [, open, look] = /(<a:p>(?:(?!<\/a:p>).)*?)<a:r>(<a:rPr(?:(?!<a:t>).)*)<a:t>Sold 1348 cups/.exec(xml)!
    const line = `${open}${red}<a:r>${look}<a:t> 1348 cups</a:t></a:r></a:p>`
    const owner = buildOoxmlZipBuffer(
      zip.listEntries().map((name) => ({
        path: name,
        data:
          name === path
            ? xml.replace(`${open}<a:r>${look}<a:t>Sold 1348 cups</a:t></a:r></a:p>`, line)
            : zip.readEntryBytes(name)!
      }))
    )
    const after = (bullets: string[]) =>
      openOoxmlZipArchive(editPptxBytes(owner, [{ kind: 'bullets', slide: 1, bullets }]).bytes, 'x').readXmlEntry(path)!
    const longer = after(['Sold 1348 cups', 'Busy weekends', '213 more members'])
    expect(longer).toContain(line)
    expect(longer).toContain(`${look}<a:t>213 more members</a:t>`)
    const changed = after(['Sold 1400 cups', 'Busy weekends'])
    expect(changed).toContain(`${look}<a:t>Sold 1400 cups</a:t>`)
    expect(changed).not.toContain('FF0000')
  })

  it('lists the slides in the order in which they are shown', () => {
    const moved = editPptxBytes(deckBytes(), [{ kind: 'move_slide', move_slide: 1, to: 3 }]).bytes
    const { slidesSummary } = inspectPptxBufferMetadata({ buffer: moved, filePath: 'x', displayPath: 'x.pptx' })
    expect(slidesSummary.slice(0, 3).map(({ title, hasNotes }) => [title, hasNotes])).toEqual([
      ['Numbers', true],
      ['bar', true],
      ['Cover', true]
    ])
    expect(slidesSummary.map(({ hasChart }) => hasChart).indexOf(true)).toBe(1)
  })

  it('reads the notes of a slide only from its own notes page', () => {
    const { zip } = deck()
    const entries = zip.listEntries().map((path) => ({
      path,
      data:
        path === 'ppt/slides/_rels/slide2.xml.rels'
          ? zip.readXmlEntry(path)!.replace(/<Relationship [^>]*notesSlide[^>]*>/, '')
          : zip.readEntryBytes(path)!
    }))
    expect(extractPptxGroundingSource(buildOoxmlZipBuffer(entries), 'x').text).not.toContain('Say this.')
  })

  it('names the sources in the language of the slide, without line numbers', () => {
    const citations = [
      { claimText: 'a', sourceLabel: 'sales.csv', lineStart: 2, lineEnd: 7 },
      { claimText: 'b', sourceLabel: 'sales.csv', lineStart: 9 }
    ]
    const text = (title: string) =>
      extractPptxGroundingSource(deckBytes([{ layout: 'cover', title, citations }]), 'x').text
    expect(text('Sales')).toMatch(/^Sources: sales\.csv$/m)
    expect(text('\u9500\u552e')).toMatch(/^\u6765\u6e90\uff1asales\.csv$/m)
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

  it('takes a photo from the phone by its full path, and no path that leaves its folder', () => {
    const codes = (path: string) =>
      lintPresentationSpec(
        PelagoPresentationSpecSchema.parse({
          title: 'Deck',
          themeId: 'corporate-clean',
          design: { requireCitations: false },
          slides: [{ id: 's1', layout: 'summary', title: 'A', bullets: ['x'], citations: [], media: { kind: 'jpg', path, altText: 'x' } }]
        })
      ).errors.map((issue) => issue.code)
    for (const path of ['shop.jpg', 'photos/Shop.JPEG', 'D:\\Company\\shop.jpg', '/home/me/shop.png']) {
      expect(codes(path), path).toEqual([])
    }
    for (const path of ['../shop.jpg', 'a/../../b.png', '\\\\server\\share\\a.jpg', '//server/share/a.jpg']) {
      expect(codes(path), path).toContain('unsafe_media_path')
    }
    expect(codes('notes.txt')).toContain('unsupported_media_ext')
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
