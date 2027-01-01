// How a deck is described, in one place: the native tool and the command of the other engines tell the same.
export const PRESENTATION_SPEC_GUIDE =
  '{ title, subtitle?, author?, themeId? ("nebula-aura-light"|"nebula-aura-dark"|"corporate-clean"), aspectRatio? ("16:9"|"4:3"), slides: [{ id, layout, title, subtitle?, bullets?: ["..."], speakerNotes?, citations?: [{ claimText, sourceLabel, lineStart?, lineEnd?, artifactId?, spanId? }] }] }. ' +
  'Each layout has its own field: ' +
  '"kpi-grid": kpis: [{ label, value, delta?, detail?, tone? ("positive"|"warning"|"negative") }]; ' +
  '"two-column": leftColumn and rightColumn: { heading?, bullets }; ' +
  '"chart": chart: { chartType ("bar"|"column"|"line"|"pie"), title?, categories: ["..."], series: [{ name, values: [1] }], showLegend?, showValues?, valueAxisTitle? }; ' +
  '"table": table: { headers, rows, highlightRows?, caption? }; ' +
  '"timeline": timeline: [{ date, title, detail? }]; ' +
  '"quote": quote: { text, attribution }; ' +
  '"summary", or "two-column" without rightColumn: media: { kind ("png" for a PNG or JPG file | "svg"), path or svg, altText, caption? }; ' +
  '"cover" and "agenda" need none. ' +
  'citations name where a fact comes from (a document, a web page) and stand on the slide. What the owner said in the order needs none; never cite the order or a task number. ' +
  'A photo may be used as it comes from the phone, from any folder you may read: Pelago turns it upright and makes it smaller, no script.'
