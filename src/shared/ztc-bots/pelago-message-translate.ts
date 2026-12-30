// The shape every translate function has, in the window and in the host, so that both word a message the same way.
export type MessageTranslate = (
  key: string,
  defaultValue: string,
  params?: Record<string, string | number>
) => string
