// The claim format, shown both in the help and in the error for a wrong claim.

const CLAIMS_EXAMPLE =
  '[{"extractionClass":"headcount","extractionText":"The team has five engineers"}]'

export const CLAIMS_FORMAT_NOTES = [
  'Claims are a JSON array. Each claim has "extractionClass" (a category you choose, such as "date" or "price") and "extractionText" (one statement, worded like the source); "attributes" (an object of plain values) is optional.',
  `Example: ${CLAIMS_EXAMPLE}`
]
