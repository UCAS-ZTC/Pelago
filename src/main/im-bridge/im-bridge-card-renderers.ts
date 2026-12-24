// Feishu Card 2.0 and Telegram inline-keyboard renderers for IM approval & question cards.
import {
  buildFeishuCard20,
  type FeishuCard20Document,
  type FeishuCardButton,
  type FeishuCardTemplate
} from './feishu-card-builder'
import type { TelegramInlineButton } from './telegram-bot-types'

export type ImApprovalCardAction = {
  id: string
  label: string
  style: 'primary' | 'default' | 'danger'
  token: string
}

export type ImRenderedCardPayload = {
  title: string
  markdown: string
  template: FeishuCardTemplate
  footerNote?: string
  actions: readonly ImApprovalCardAction[]
}

export function renderFeishuApprovalCard(payload: ImRenderedCardPayload): FeishuCard20Document {
  const buttons: FeishuCardButton[] = payload.actions.map((act) => ({
    id: act.id,
    label: act.label,
    style: act.style,
    callbackValue: { t: act.token }
  }))
  return buildFeishuCard20({
    title: payload.title,
    markdown: payload.markdown,
    template: payload.template,
    ...(payload.footerNote ? { footerNote: payload.footerNote } : {}),
    ...(buttons.length > 0 ? { buttons } : {})
  })
}

export function renderTelegramApprovalMessage(payload: ImRenderedCardPayload): {
  text: string
  buttons: readonly (readonly TelegramInlineButton[])[]
} {
  const footer = payload.footerNote ? `\n\n${payload.footerNote}` : ''
  const text = `**${payload.title}**\n\n${payload.markdown}${footer}`
  if (payload.actions.length === 0) {
    return { text, buttons: [] }
  }
  if (payload.actions.length <= 3) {
    return {
      text,
      buttons: [payload.actions.map((act) => ({ text: act.label, callback_data: act.token }))]
    }
  }
  const rows: TelegramInlineButton[][] = []
  const optionActs = payload.actions.filter((a) => a.id.startsWith('opt_') || a.id.startsWith('tog_'))
  const controlActs = payload.actions.filter(
    (a) => !a.id.startsWith('opt_') && !a.id.startsWith('tog_')
  )
  for (let i = 0; i < optionActs.length; i += 2) {
    rows.push(
      optionActs.slice(i, i + 2).map((act) => ({ text: act.label, callback_data: act.token }))
    )
  }
  if (controlActs.length > 0) {
    for (let i = 0; i < controlActs.length; i += 3) {
      rows.push(
        controlActs.slice(i, i + 3).map((act) => ({ text: act.label, callback_data: act.token }))
      )
    }
  }
  return { text, buttons: rows }
}
