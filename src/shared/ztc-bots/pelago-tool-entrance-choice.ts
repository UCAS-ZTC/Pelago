// Whether a company uses the tool entrance: what its owner chose by hand, else this version's default.

/** THE SWITCH for everybody who never chose: `true` turns the entrance on in new and in existing companies. */
export const TOOL_ENTRANCE_ON_BY_DEFAULT: boolean = false

export type ToolEntranceChoice = {
  toolEntranceEnabled: boolean
  /** Somebody set it by hand; absent where the value only follows the default. */
  toolEntranceChosen?: true
}

/** Up to 0.2.23 every save of any company setting also wrote `false` here, so a bare `false` is nobody's choice. A bare
 *  value other than the default can only have come from the switch. */
export function toolEntranceChoice(
  saved: { toolEntranceEnabled?: boolean; toolEntranceChosen?: boolean } | null | undefined,
  byDefault: boolean = TOOL_ENTRANCE_ON_BY_DEFAULT
): ToolEntranceChoice {
  const value = saved?.toolEntranceEnabled
  if (value !== undefined && (saved?.toolEntranceChosen === true || (value && !byDefault))) {
    return { toolEntranceEnabled: value, toolEntranceChosen: true }
  }
  return { toolEntranceEnabled: byDefault }
}
