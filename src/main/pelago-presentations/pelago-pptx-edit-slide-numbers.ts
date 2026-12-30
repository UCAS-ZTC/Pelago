// Slides that were moved, copied or removed: the page number Pelago itself wrote on a slide follows its new place.
import type { PptxPackage } from './pelago-pptx-edit-package'

const NUMBER_SHAPE_RE = /(<p:cNvPr\b[^>]*\bname="slide-number"(?:(?!<\/p:sp>)[\s\S])*?<a:t>)(\d+)( \/ \d+)?(<\/a:t>)/

/** Decks of earlier versions carry "2 / 5" as plain text; newer ones a number field with the last value shown. */
export function renumberPelagoSlides(pkg: PptxPackage): void {
  const slides = pkg.listSlides()
  for (const slide of slides) {
    const xml = pkg.readXml(slide.partPath)
    const next = xml?.replace(
      NUMBER_SHAPE_RE,
      (_all, open: string, _old: string, total: string | undefined, close: string) =>
        `${open}${slide.slideNumber}${total ? ` / ${slides.length}` : ''}${close}`
    )
    if (next && next !== xml) {
      pkg.writeXml(slide.partPath, next)
    }
  }
}
