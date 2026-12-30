import { PNG } from 'pngjs'
import { describe, expect, it } from 'vitest'
import { parseDocxImageAsset } from './pelago-docx-image-codec'
import { computeDocxImageExtentEmu } from './pelago-docx-image-size'
import { buildDocxFromMarkdown, parseDocxMarkdown } from './pelago-docx-writer'

const CM = 360_000
const picture = (width: number, height: number) =>
  parseDocxImageAsset(PNG.sync.write(new PNG({ width, height })), 'shop.png')

/** The sizes in centimetres of the pictures in the document that this text makes. */
function placed(markdown: string, width = 1500, height = 2000): readonly string[] {
  return written(markdown, width, height).placedImages
}
const written = (markdown: string, width = 1500, height = 2000) =>
  buildDocxFromMarkdown(markdown, { images: new Map([['a.png', picture(width, height)]]) })

describe('the size of a picture in a Word document', () => {
  it('leaves room for the text when nothing is asked: a tall photo takes half a page', () => {
    const [size] = placed('Text\n\n![Shop](a.png)\n\nMore')
    const [wide, high] = size!.match(/[\d.]+(?= x| cm)/g)!.map(Number)
    expect(high).toBeLessThan(13)
    expect(high).toBeGreaterThan(10)
    expect(wide! / high!).toBeCloseTo(0.75, 1)
  })

  it.each([
    ['![Shop](a.png){width=8cm}', 'shop.png 8 x 10.7 cm'],
    ['![Shop](a.png){ width = 80mm }', 'shop.png 8 x 10.7 cm'],
    ['![Shop](a.png){width="3in"}', 'shop.png 7.6 x 10.2 cm'],
    ['![Shop](a.png){height=6cm}', 'shop.png 4.5 x 6 cm'],
    ['![Shop](a.png){width=20cm height=6cm}', 'shop.png 4.5 x 6 cm'],
    ['![Shop|8cm](a.png)', 'shop.png 8 x 10.7 cm'],
    ['![Shop|width=8cm](a.png)', 'shop.png 8 x 10.7 cm'],
    ['![Shop][p]{width=8cm}\n\n[p]: a.png', 'shop.png 8 x 10.7 cm']
  ])('follows %s and shows nothing of it', (markdown, expected) => {
    const document = written(markdown)
    expect(document.placedImages).toEqual([expected])
    expect(document.plainText).toContain('Shop')
    expect(document.plainText).not.toMatch(/width|height|cm|[{}|]/)
  })

  it('enlarges a small picture only when asked, and never beyond the page', () => {
    expect(placed('![Logo](a.png)', 96, 96)).toEqual(['shop.png 2.5 x 2.5 cm'])
    expect(placed('![Logo](a.png){width=6cm}', 96, 96)).toEqual(['shop.png 6 x 6 cm'])
    const area = { width: 9_000, height: 13_000 }
    for (const width of [{ emu: 90 * CM }, { percent: 100 }]) {
      const { cx, cy } = computeDocxImageExtentEmu(picture(1500, 2000), area.width, area.height, { width })
      expect(cx).toBeLessThanOrEqual(area.width * 635)
      expect(cy).toBeLessThanOrEqual(area.height * 635)
    }
  })

  it('leaves other brackets and captions with a bar alone', () => {
    expect(written('![Shop](a.png){see note}').plainText).toContain('{see note}')
    expect(written('![Front | side](a.png)').plainText).toContain('Front | side')
    expect(parseDocxMarkdown('![Shop](a.png) {width=8cm} wide').imageSizes.size).toBe(1)
    expect(written('![Shop](a.png){width=0cm}').placedImages).toHaveLength(1)
  })
})
