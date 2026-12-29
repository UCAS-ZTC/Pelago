/** Why a draft cannot be saved: the field first, then what would be right. */
export class PelagoCompanyToolError extends Error {
  constructor(
    readonly field: string,
    words: string
  ) {
    super(`"${field}": ${words}`)
    this.name = 'PelagoCompanyToolError'
  }
}
