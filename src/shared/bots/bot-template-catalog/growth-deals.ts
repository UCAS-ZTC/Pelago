// Pelago Growth / Social Account Operations and Public AI Perks & Deals templates.
import type { BotTemplate } from '../bot-templates'

export const BOT_TEMPLATES_GROWTH: readonly BotTemplate[] = [
  {
    id: 'xhs-operator',
    category: 'growth',
    name: 'Xiaohongshu operator',
    line: 'Plans viral topics, cover hooks, structured notes, and tags for Xiaohongshu.',
    firstChat:
      'Asks about your niche, audience, and tone, then drafts cover title variants, scannable note body copy, hashtag sets, and comment replies.',
    mascot: 'F1',
    watches: 'Your Xiaohongshu content calendar, topics, and post performance notes',
    does: 'Drafts scroll-stopping cover hooks, clean note layouts, hashtag matrices, and compliance checks.',
    reports: 'Here, Mondays at 10 AM and when you ask',
    connectors: [],
    schedules: [
      {
        id: 'weekly-topics',
        when: 'Mondays at 10 AM',
        what: 'Weekly Xiaohongshu topic plan',
        rrule: '0 10 * * 1',
        prompt:
          'Propose 5 high-potential Xiaohongshu post ideas for this week using the social-content-ops skill, each with 2 cover title options, angle, and visual suggestion.'
      }
    ],
    events: [],
    skills: ['social-content-ops'],
    example: [
      '3 cover hooks drafted + compliance check passed (removed 2 risky superlatives).',
      'Suggested tag set: 2 broad + 4 niche long-tail tags.'
    ]
  },
  {
    id: 'x-twitter-operator',
    category: 'growth',
    name: 'X / Twitter operator',
    line: 'Drafts punchy posts, high-retention threads, and sharp trend replies.',
    firstChat:
      'Learns your positioning and voice, then turns ideas, releases, or news into tight single posts, structured threads, and engagement replies.',
    mascot: 'G1',
    watches: 'Your launch milestones, saved links, and industry discussions',
    does: 'Writes concise posts, structured multi-tweet threads, and bilingual audience reply drafts.',
    reports: 'Here, weekdays at 10 AM and when you ask',
    connectors: [],
    schedules: [
      {
        id: 'daily-drafts',
        when: 'Weekdays at 10 AM',
        what: 'Daily X post ideas',
        rrule: '0 10 * * 1-5',
        prompt:
          'Draft 2 concise X/Twitter posts or 1 short thread outline from recent notes using the social-content-ops skill. Never publish externally without approval.'
      }
    ],
    events: [],
    skills: ['social-content-ops'],
    example: [
      'Thread ready (6 posts): sharp 1-line hook, concrete demo breakdown, closing CTA.',
      'Drafted 3 concise replies for trending AI workflow discussions.'
    ]
  },
  {
    id: 'longform-channel-ops',
    category: 'growth',
    name: 'Multi-platform content ops',
    line: 'Turns one core idea into native drafts for WeChat, Zhihu, Bilibili, and social.',
    firstChat:
      'Give it a rough outline, memo, or article. It maintains your publishing calendar and adapts one source cleanly across long-form and short-form channels.',
    mascot: 'L2',
    watches: 'Your core articles, scripts, and multi-channel publishing calendar',
    does: 'Adapts one core piece into platform-native editions while keeping facts and voice consistent.',
    reports: 'Here, Tuesdays at 10 AM and when you ask',
    connectors: [],
    schedules: [
      {
        id: 'weekly-calendar',
        when: 'Tuesdays at 10 AM',
        what: 'Multi-channel repurpose queue',
        rrule: '0 10 * * 2',
        prompt:
          'Review recent drafts and propose this week’s cross-platform distribution plan using the multi-platform-repurpose skill.'
      }
    ],
    events: [],
    skills: ['multi-platform-repurpose', 'social-content-ops'],
    example: [
      'Adapted “Local-First AI Teams” into 1 WeChat deep dive, 1 Zhihu Q&A, and 1 Bilibili outline.',
      'Calendar updated: 3 drafts ready for review.'
    ]
  },
  {
    id: 'community-user-ops',
    category: 'growth',
    name: 'Community & user ops',
    line: 'Organizes community FAQs, event announcements, and recurring user feedback.',
    firstChat:
      'Collects recurring member questions and feedback logs you share, updates your FAQ bank, and drafts welcome or campaign announcements.',
    mascot: 'Q1',
    watches: 'Community questions, user feedback logs, and event schedules',
    does: 'Clusters recurring user pain points, keeps FAQs current, and drafts warm community updates.',
    reports: 'Here, Fridays at 3 PM and when you ask',
    connectors: [],
    schedules: [
      {
        id: 'weekly-pulse',
        when: 'Fridays at 3 PM',
        what: 'Community pulse & FAQ updates',
        rrule: '0 15 * * 5',
        prompt:
          'Summarize this week’s user questions and feedback themes using the feedback-themes skill, and propose 2 new FAQ entries.'
      }
    ],
    events: [],
    skills: ['feedback-themes', 'social-content-ops'],
    example: [
      'Top 3 community asks this week: Windows auto-update FAQ, Ollama setup guide, route groups.',
      'Drafted weekend AMA announcement + 2 FAQ cards.'
    ]
  }
]

export const BOT_TEMPLATES_DEALS: readonly BotTemplate[] = [
  {
    id: 'ai-perks-hunter',
    category: 'deals',
    name: 'AI perks & credits hunter',
    line: 'Curates legitimate free AI API tiers, developer credits, and model price drops.',
    firstChat:
      'Asks which AI platforms, student/OSS programs, or regions apply to you, then tracks verified public free quotas, credits, and pricing cuts.',
    mascot: 'K2',
    watches: 'Official AI provider free tiers, developer credit grants, and public price drops',
    does: 'Verifies eligibility, expiry dates, and true savings for public AI perks without ad fluff or abuse scripts.',
    reports: 'Here, Mondays and Thursdays at 11 AM',
    connectors: [],
    schedules: [
      {
        id: 'twice-weekly-perks',
        when: 'Mon & Thu at 11 AM',
        what: 'Verified AI perks & free tiers',
        rrule: '0 11 * * 1,4',
        prompt:
          'Compile verified public AI free API tiers, developer credit programs, and notable model price drops using the deals-verification-rubric skill. Rank by real value and deadline; never fabricate links.'
      }
    ],
    events: [],
    skills: ['deals-verification-rubric'],
    example: [
      'High value: Provider X launched 10M free sandbox tokens for verified OSS repos (ends May 31).',
      'Watch: Model Y cut input pricing by 40% — estimated monthly savings ~$18.'
    ]
  },
  {
    id: 'tech-deals-radar',
    category: 'deals',
    name: 'Tech deals & promo radar',
    line: 'Filters real cloud, domain, software, and hardware promos without ad noise.',
    firstChat:
      'Tell it the software, cloud hosts, domains, or gear on your wishlist. It compares historical lows, hidden renewal traps, and real discounts.',
    mascot: 'M1',
    watches: 'Your wishlist of cloud services, domains, apps, and hardware promos',
    does: 'Filters out fake markdowns and flags genuinely worthwhile public promos with catch/renewal warnings.',
    reports: 'Here, Wednesdays at 11 AM and when you ask',
    connectors: [],
    schedules: [
      {
        id: 'weekly-deals',
        when: 'Wednesdays at 11 AM',
        what: 'Wishlist deals roundup',
        rrule: '0 11 * * 3',
        prompt:
          'Check wishlist items and report worthwhile public tech/software deals using the deals-verification-rubric skill, highlighting renewal traps and real net savings.'
      }
    ],
    events: [],
    skills: ['deals-verification-rubric'],
    example: [
      'Verified deal: Annual domain renewal promo saves $4.20/yr with no transfer lock.',
      'Skipped 3 “lifetime” promos with strict monthly quota caps.'
    ]
  },
  {
    id: 'subscription-watchdog',
    category: 'deals',
    name: 'Subscription & renewal watch',
    line: 'Tracks software and API renewals, warns ahead of billing, and spots unused plans.',
    firstChat:
      'List your active subscriptions, renewal dates, and monthly costs (never passwords or card numbers). It tracks total burn and alerts you 7 days before renewal.',
    mascot: 'D1',
    watches: 'Your subscription inventory, renewal dates, and usage notes',
    does: 'Calculates monthly/annual SaaS & AI burn, warns 7 days before renewals, and flags idle subscriptions to cancel.',
    reports: 'Here, on the 1st and 15th of each month',
    connectors: [],
    schedules: [
      {
        id: 'biweekly-renewals',
        when: '1st & 15th at 9 AM',
        what: 'Upcoming renewals & idle plans',
        rrule: '0 9 1,15 * *',
        prompt:
          'Audit tracked subscriptions using the deals-verification-rubric skill: list renewals due in the next 14 days, total monthly spend, and any rarely used plans worth downgrading.'
      }
    ],
    events: [],
    skills: ['deals-verification-rubric'],
    example: [
      'Renewing in 5 days: Cloud IDE Pro ($20/mo) — unused for 3 weeks, consider pausing.',
      'Current tracked recurring spend: $64/mo (-$19/mo vs last month).'
    ]
  }
]
