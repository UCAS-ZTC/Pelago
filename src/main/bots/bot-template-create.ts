// Create from a built-in template: the bot is made from the owner's reviewed seed (SOUL.md), then gets the
// template's package from this host's own catalog: the skills the owner kept, schedules turned off, and
// a setup note offering its event automations and connectors in its first chat.
import type { Bot } from '../../shared/bot-types'
import { BOT_OWN_SKILLS_FOLDER } from '../../shared/bots/bot-package'
import { botTemplate, type BotTemplate } from '../../shared/bots/bot-templates'
import type { BotCreateParams } from '../../shared/rpc-contract/bots-params'
import type { BotController, BotOrigin } from './bot-controller'
import {
  applyBotPackage,
  type BotPackageApply,
  type BotPackageApplyDeps
} from './bot-package-apply'
import { BOT_TEMPLATE_SKILL_TEXT } from './bot-template-skill-text'

export type BotTemplateCreateParams = BotCreateParams & {
  fromTemplate: NonNullable<BotCreateParams['fromTemplate']>
}

export type BotTemplateCreateDeps = BotPackageApplyDeps & {
  bots: Pick<BotController, 'create' | 'delete'>
}

export function templatePackage(
  template: BotTemplate,
  keptSkills: readonly string[],
  options?: {
    language?: 'zh' | 'zh-Hant' | 'en'
    shownName?: string
    /** The schedules' names as the owner read them, by schedule id. */
    scheduleNames?: Readonly<Record<string, string>>
    /** The schedules' prompts in the owner's language, by schedule id. */
    schedulePrompts?: Readonly<Record<string, string>>
    /** The suggested event rules' prompts in the owner's language, by event id. */
    eventPrompts?: Readonly<Record<string, string>>
  }
): BotPackageApply {
  const kept = new Set(keptSkills)
  const displayName = options?.shownName?.trim() || template.name
  const langSuffix =
    options?.language === 'zh'
      ? ' (Respond and write all deliverables in Simplified Chinese unless asked otherwise.)'
      : options?.language === 'zh-Hant'
        ? ' (Respond and write all deliverables in Traditional Chinese unless asked otherwise.)'
        : ''
  const scheduleSeparator =
    options?.language === 'zh' || options?.language === 'zh-Hant' ? '\uFF1A' : ': '
  const scheduleName = ({ id, what }: BotTemplate['schedules'][number]): string =>
    `${displayName}${scheduleSeparator}${options?.scheduleNames?.[id] ?? what}`
  // Use the client's localized prompt without appending the English language suffix; if a client fell
  // back to the raw English prompt under a non-English UI language, keep the suffix as a safety net.
  const resolvePrompt = (provided: string | undefined, english: string): string => {
    const trimmed = provided?.trim()
    if (trimmed && (!langSuffix || trimmed !== english)) {
      return trimmed
    }
    return `${english}${langSuffix}`
  }
  return {
    files: template.skills
      .filter((skill) => kept.has(skill))
      .map((skill) => ({
        to: `${BOT_OWN_SKILLS_FOLDER}/${skill}/SKILL.md`,
        text: BOT_TEMPLATE_SKILL_TEXT[skill]
      })),
    tools: [],
    schedules: template.schedules.map((schedule) => ({
      name: scheduleName(schedule),
      prompt: resolvePrompt(options?.schedulePrompts?.[schedule.id], schedule.prompt),
      rrule: schedule.rrule
    })),
    setup: {
      template: displayName,
      firstSteps: `${template.firstChat}${langSuffix}`,
      connectors: [...template.connectors],
      toolsToSignIn: [],
      schedulesOff: template.schedules.map(scheduleName),
      eventsSuggested: template.events.map(({ id, name, source, event, prompt }) => ({
        name,
        source,
        event,
        prompt: resolvePrompt(options?.eventPrompts?.[id], prompt)
      })),
      ...(template.needsSetup ? { sharerNote: template.needsSetup } : {})
    }
  }
}

/** How a template makes a bot: its create params and origin, then its package once the bot exists. A
 *  template this host doesn't have (a newer client's catalog) makes the bot from its seed alone. */
export function botTemplateCreation(
  deps: BotPackageApplyDeps,
  input: BotTemplateCreateParams
): { params: BotCreateParams; origin?: BotOrigin; finish: (bot: Bot) => Promise<Bot> } {
  const { fromTemplate, ...params } = input
  const template = botTemplate(fromTemplate.id)
  if (!template) {
    return { params, finish: async (bot) => bot }
  }
  const language = params.botLanguage
  const shownName = params.templateNameShown
  return {
    params,
    origin: { templateId: template.id },
    finish: (bot) =>
      applyBotPackage(
        deps,
        bot,
        templatePackage(template, fromTemplate.skills, {
          language,
          shownName,
          scheduleNames: fromTemplate.scheduleNames,
          schedulePrompts: fromTemplate.schedulePrompts,
          eventPrompts: fromTemplate.eventPrompts
        })
      )
  }
}

export async function createBotFromTemplate(
  deps: BotTemplateCreateDeps,
  input: BotTemplateCreateParams
): Promise<Bot> {
  const made = botTemplateCreation(deps, input)
  return made.finish(await deps.bots.create(made.params, made.origin))
}
