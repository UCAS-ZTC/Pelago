// Where the value axis of a bar chart starts. Office lets it start just below the smallest bar when all are nearly
// alike, so a steady business looks like ups and downs: a bar says "how much" only from zero on.

/** Office leaves zero out by itself when the bars differ by less than a sixth of the longest. */
function wouldLeaveZeroOut(values: readonly number[]): boolean {
  const max = Math.max(...values)
  return max > 0 && Math.min(...values) >= 0 && (max - Math.min(...values)) * 6 <= max
}

/** The `c:scaling` of the value axis; lines show a course and keep the scale Office picks. */
export function valueAxisScalingXml(isBars: boolean, values: readonly number[]): string {
  const known = values.filter(Number.isFinite)
  const min = isBars && known.length > 0 && wouldLeaveZeroOut(known) ? '<c:min val="0"/>' : ''
  return `<c:scaling><c:orientation val="minMax"/>${min}</c:scaling>`
}

/** After numbers were changed: a loss would hang below an axis that is held at zero, and nobody would see it. */
export function withoutZeroStartForLosses(chartXml: string, values: readonly (number | null)[]): string {
  return values.some((value) => value !== null && value < 0)
    ? chartXml.replace(/(<c:scaling>(?:(?!<\/c:scaling>)[\s\S])*?)<c:min val="0"\/>/g, '$1')
    : chartXml
}
