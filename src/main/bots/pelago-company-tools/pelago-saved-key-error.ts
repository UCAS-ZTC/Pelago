/** A saved key a tool server asked for and did not get. */
export class SavedKeyError extends Error {
  constructor(
    message: string,
    readonly code: string
  ) {
    super(message)
  }
}
