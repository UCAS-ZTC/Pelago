const CALL_AS_TEXT = /^\s*(?:```\w*\s*)?(?:\*\*\* Begin Patch|<(?:tool_call|function_calls|invoke)\b|\{\s*"(?:tool|name|function)"\s*:|delegation_(?:report|progress|ask)\s*\()/m

/** A patch or a tool call that was written down and not made. */
export const isCallAsText = (text: string): boolean => CALL_AS_TEXT.test(text)
