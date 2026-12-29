// google.gmail.*, google.calendar.*, google.contacts.*: reads as a Google account signed in on this
// host, for its owner or a bot whose Google is on. Tokens never leave the host.
import {
  getCalendarEvent,
  listCalendarEvents,
  listCalendars
} from '../../../google/google-calendar-read'
import { findContacts } from '../../../google/google-contacts-read'
import { downloadGmailAttachment, readGmail, searchGmail } from '../../../google/google-gmail-read'
import {
  CalendarCalendarsParams,
  CalendarGetParams,
  CalendarListParams,
  ContactsFindParams,
  GmailAttachmentParams,
  GmailReadParams,
  GmailSearchParams
} from '../../../../shared/rpc-contract/google-read-params'
import { markTurnReadExternalContent } from '../../../pelago-direct/pelago-direct-turn-external-reads'
import { defineMethod } from '../core'
import { googleApiForCaller, resolveGoogleCallerIdentity } from '../google-caller-api'

function noteBotEmailRead(
  params: { botToken?: string; callerSessionId?: string },
  context: Parameters<typeof resolveGoogleCallerIdentity>[1]
): void {
  const caller = resolveGoogleCallerIdentity(params, context)
  if (caller.kind === 'bot' && caller.sessionId) {
    markTurnReadExternalContent(caller.sessionId)
  }
}

export const GOOGLE_READ_METHODS = [
  defineMethod({
    name: 'google.gmail.search',
    permission: 'workspace',
    params: GmailSearchParams,
    handler: async (params, context) => {
      const api = await googleApiForCaller(params, context)
      noteBotEmailRead(params, context)
      return searchGmail(api, params)
    }
  }),
  defineMethod({
    name: 'google.gmail.read',
    permission: 'workspace',
    params: GmailReadParams,
    handler: async (params, context) => {
      const api = await googleApiForCaller(params, context, [params.ref])
      noteBotEmailRead(params, context)
      return readGmail(api, params)
    }
  }),
  defineMethod({
    name: 'google.gmail.attachment',
    permission: 'workspace',
    params: GmailAttachmentParams,
    handler: async (params, context) =>
      downloadGmailAttachment(await googleApiForCaller(params, context), params.ref)
  }),
  defineMethod({
    name: 'google.calendar.list',
    permission: 'workspace',
    params: CalendarListParams,
    handler: async (params, context) =>
      listCalendarEvents(await googleApiForCaller(params, context), { ...params, now: Date.now() })
  }),
  defineMethod({
    name: 'google.calendar.calendars',
    permission: 'workspace',
    params: CalendarCalendarsParams,
    handler: async (params, context) =>
      listCalendars(await googleApiForCaller(params, context), Date.now())
  }),
  defineMethod({
    name: 'google.calendar.get',
    permission: 'workspace',
    params: CalendarGetParams,
    handler: async (params, context) =>
      getCalendarEvent(await googleApiForCaller(params, context), { ...params, now: Date.now() })
  }),
  defineMethod({
    name: 'google.contacts.find',
    permission: 'workspace',
    params: ContactsFindParams,
    handler: async (params, context) =>
      findContacts(await googleApiForCaller(params, context), params.query)
  })
] as const
