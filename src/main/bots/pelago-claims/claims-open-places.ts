// Places a maker left open on purpose: "to be confirmed", a line to write on. They are told as they are; an order often
// wants them rather than something made up.
import { simplified } from './claims-words'

const OPEN_WORDS = '待定|待补充?|待填写?|待确认|待完善|请填写|未填|TBD|TODO|to be (?:confirmed|announced|added|filled in)'
const OPEN_PLACE = new RegExp(
  `[【[（(][^】\\]）)\\n]{0,20}(?:${OPEN_WORDS})[^】\\]）)\\n]{0,20}[】\\]）)]|(?:${OPEN_WORDS})(?!事项|项目|名单)|_{3,}|\\b[xX]{3,}\\b`,
  'g'
)
const WHOLE_CELL_OPEN = new RegExp(`^[\\s【[（(]*(?:${OPEN_WORDS}|_{2,}|[xX]{2,}|[?\\uff1f]+)[\\s】\\]）)]*$`, 'i')

export const isOpenPlace = (cell: string): boolean => WHOLE_CELL_OPEN.test(simplified(cell))

/** As they are written. */
export const openPlacesIn = (text: string): string[] =>
  // `simplified` keeps the length, so a place in one is the same in the other.
  [...simplified(text).matchAll(OPEN_PLACE)].map(({ 0: place, index }) => text.slice(index, index + place.length))
