import type { BotToolEntry } from '../bot-tool-entry-extras'

/** The name the owner gave it, else the server's own. */
export const titleOfToolEntry = ({ extras, server }: BotToolEntry): string =>
  typeof extras.title === 'string' && extras.title ? extras.title : server.name
