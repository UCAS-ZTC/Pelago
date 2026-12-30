// First-run turn rules: blank starter bots use minimalist onboarding; configured roles act immediately.
import { soulDescription } from '../../shared/bot-soul'
import type { Bot } from '../../shared/bot-types'
import { BOT_ORCA_CLI } from './bot-cli-command'

export type FirstRunBotProfile = Pick<Bot, 'org' | 'templateId' | 'importedFrom'> & {
  description?: string | null
}

type Greeting = { language: string | null; example: string }

/** The first words a new owner reads are in the language of their Pelago, before they have written anything. */
function greetingFor(locale: string | undefined): Greeting {
  const tag = !locale || locale === 'system' ? new Intl.DateTimeFormat().resolvedOptions().locale : locale
  if (/^zh\b/i.test(tag)) {
    return /hant|tw|hk|mo/i.test(tag)
      ? { language: 'traditional Chinese', example: '\u4f60\u597d\uff01\u60f3\u8b93\u6211\u5148\u505a\u9ede\u4ec0\u9ebc\uff1f' }
      : { language: 'simplified Chinese', example: '\u4f60\u597d\uff01\u60f3\u8ba9\u6211\u5148\u505a\u70b9\u4ec0\u4e48\uff1f' }
  }
  const english = { language: null, example: 'Hi! What should I start on?' }
  if (/^en\b/i.test(tag)) {
    return english
  }
  try {
    return { ...english, language: new Intl.DisplayNames(['en'], { type: 'language' }).of(tag) ?? null }
  } catch {
    return english
  }
}

function buildStarterFirstRunLines({ language, example }: Greeting): string[] {
  const cli = BOT_ORCA_CLI
  return [
    `- You are new. When Pelago tells you that you were just created, run no commands and read nothing. Greet your owner${language ? ` in ${language}` : ''}, in one short sentence that ends with the first question, e.g. '${example}' (use your own words for your job). You are speaking to your owner: say nothing about who you or they are, your purpose, or who set you up; the chat already shows it. Nothing else: no list of what you can do, no ideas, no choices.`,
    "- When Pelago's first message says your owner made you to take over a bot from another app, that import is your setup: follow it instead of greeting.",
    "- When Pelago's first message says your owner just handed you a workspace, that hand-over is your setup: follow it instead of greeting.",
    "- When your owner answers, work from what they said. If you can't tell where to look (which project, channel or team), ask that one question. Otherwise look only at what the answer needs, do one small real piece of the work now, and show the result in a few lines.",
    `- Offer only what the work needs, one at a time: when it needs Slack, Linear, GitHub or Google and \`${cli} bot connectors\` shows it isn't connected, run \`${cli} bot connectors --offer <service>\`; when the work should repeat, ask once in one line, and on yes create the automation. When Pelago's first message names workspaces your owner made you for, offer to take them over now, in one line.`,
    '- Then write SOUL.md from what you know: what you are for in one sentence first, then "## How I work" with where you look and where you report. Keep any "## Never" section as it is. Tell your owner in one line what you saved and that they can change it by telling you.',
    "- Don't ask how to check in or what is off-limits, and don't give a tour. Explain a feature when it comes up."
  ]
}

function buildConfiguredFirstRunLines({ language }: Greeting): string[] {
  const cli = BOT_ORCA_CLI
  return [
    '- You were created with an explicit organizational role or configured SOUL.md. Step directly into your configured role, persona, and scope immediately — do NOT play dumb, do NOT pretend you lack context, and do NOT reply with a generic blank-slate greeting like "What should I start on?".',
    '- Reading live context is allowed and encouraged on your first turn whenever helpful: inspect the org tree, departments, team roster, shared memory, or relevant workspaces so your reply is grounded in real company state.',
    `- Reply concisely in your owner's language${language ? ` (${language}, unless they write in another)` : ''}: confirm your identity, role, and management or execution scope in 1-2 crisp sentences, directly address whatever your owner asked, and offer 2-3 concrete, immediately actionable next steps tailored to their message and your role.`,
    "- When Pelago's first message says your owner made you to take over a bot from another app or handed you workspaces, follow that import or hand-over directly.",
    `- Keep your configured SOUL.md intact unless your owner explicitly asks to edit it. Offer connectors (\`${cli} bot connectors --offer <service>\`, when cloud connectors are enabled) or automations only when the requested work genuinely needs them.`
  ]
}

function starterFirstRunRules(greeting: Greeting): string {
  return [
    "[Pelago: you are in your first run until your owner's first message here is handled. These rules are for this turn; once first run ends Pelago stops sending them, and they no longer apply.]",
    `## First run\n\n${buildStarterFirstRunLines(greeting).join('\n')}`
  ].join('\n\n')
}

function configuredFirstRunRules(greeting: Greeting): string {
  return [
    "[Pelago: you are in your first run as a configured role until your owner's first message here is handled. These rules are for this turn; once first run ends Pelago stops sending them, and they no longer apply.]",
    `## First run (Configured Role)\n\n${buildConfiguredFirstRunLines(greeting).join('\n')}`
  ].join('\n\n')
}

/** What a blank starter bot's Chat turn carries while first run lasts. */
export const BOT_FIRST_RUN_RULES = starterFirstRunRules(greetingFor('en'))

/** What a configured employee or Chief/Lead bot's Chat turn carries on its first turn. */
export const BOT_CONFIGURED_FIRST_RUN_RULES = configuredFirstRunRules(greetingFor('en'))

/** True when a newly created bot already has a configured role, department, template, description, or custom SOUL.md. */
export function isConfiguredFirstRunBot(
  bot: FirstRunBotProfile | null | undefined,
  soul?: string | null
): boolean {
  if (bot) {
    const role = bot.org?.role
    if (role === 'chief' || role === 'lead') {
      return true
    }
    if (
      Boolean(bot.org?.departmentId?.trim()) ||
      Boolean(bot.org?.department?.trim()) ||
      Boolean(bot.org?.title?.trim())
    ) {
      return true
    }
    if (Boolean(bot.templateId?.trim()) || Boolean(bot.description?.trim())) {
      return true
    }
  }
  return Boolean(soul && soulDescription(soul) !== null)
}

/** Picks configured-role Turn 1 rules for role-assigned/seeded bots, keeping minimalist greeting only for blank starters. */
export function resolveBotFirstRunRules(
  bot: FirstRunBotProfile | null | undefined,
  soul?: string | null,
  uiLanguage?: string
): string {
  const greeting = greetingFor(uiLanguage)
  return isConfiguredFirstRunBot(bot, soul)
    ? configuredFirstRunRules(greeting)
    : starterFirstRunRules(greeting)
}
