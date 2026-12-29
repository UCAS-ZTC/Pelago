// Lets Codex put a question card into the chat, as employees on every other engine can.
// Codex offers its question tool in plan mode only unless this is set; it calls the setting unfinished and
// would warn about it in every chat.
export const CODEX_QUESTIONS_ON_ARGS: readonly string[] = [
  '-c',
  'features.default_mode_request_user_input=true',
  '-c',
  'suppress_unstable_features_warning=true'
]
