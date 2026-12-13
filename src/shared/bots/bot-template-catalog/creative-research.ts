// Pelago Content Creation, Visual Direction, Research & Personal Learning templates.
import type { BotTemplate } from '../bot-templates'

export const BOT_TEMPLATES_CREATIVE: readonly BotTemplate[] = [
  {
    id: 'all-round-copywriter',
    category: 'creative',
    name: 'All-round copywriter',
    line: 'Writes crisp product copy, articles, and speeches—and strips stiff AI tone.',
    firstChat:
      'Share your rough draft, audience, and goal. It rewrites stiff passages into natural human prose and offers sharp headline and angle variations.',
    mascot: 'T1',
    watches: 'Your drafts, product launches, landing pages, and brand voice notes',
    does: 'Drafts and polishes marketing copy, essays, emails, and speeches free of robotic AI cliches.',
    reports: 'Here, when you ask',
    connectors: [],
    schedules: [],
    events: [],
    skills: ['copywriting-deai-style'],
    example: [
      'Rewrote hero copy in 2 voices (direct & story-led); cut 38% filler words.',
      'Flagged 4 buzzword phrases and replaced them with concrete outcomes.'
    ]
  },
  {
    id: 'visual-prompt-director',
    category: 'creative',
    name: 'AI visual & prompt director',
    line: 'Designs art-directed image prompts and consistent visual styles for drawing tools.',
    firstChat:
      'Describe the scene, poster, icon, or illustration style you want. It crafts 6-element prompts for Midjourney/Flux/image tools and invokes connected image MCP tools when available.',
    mascot: 'P3',
    watches: 'Your visual briefs, brand palettes, and image-series style references',
    does: 'Produces camera, lighting, palette, and style-locked image prompts plus multi-option art direction.',
    reports: 'Here, when you ask',
    connectors: [],
    schedules: [],
    events: [],
    skills: ['visual-prompt-craft'],
    example: [
      '3 art directions ready: editorial daylight, isometric 3D clay, and minimal line-art cover.',
      'Locked shared palette & lighting anchor so all 5 slides look cohesive.'
    ]
  },
  {
    id: 'deck-pitch-architect',
    category: 'creative',
    name: 'Deck & pitch architect',
    line: 'Turns raw notes into logical slide outlines, per-slide copy, and speaker scripts.',
    firstChat:
      'Drop your report, doc, or goal and target audience. It structures a pyramid slide deck with clear headlines, visual layout cues, and concise speaker notes.',
    mascot: 'R3',
    watches: 'Your reports, memos, and presentation goals',
    does: 'Builds slide-by-slide outlines, punchy headlines, chart/visual suggestions, and talk tracks.',
    reports: 'Here, when you ask',
    connectors: [],
    schedules: [],
    events: [],
    skills: ['spec-format', 'copywriting-deai-style'],
    example: [
      '10-slide Q3 review outline ready: 1 takeaway headline per slide + suggested KPI chart types.',
      'Included a 5-minute speaker script with transition cues.'
    ]
  },
  {
    id: 'video-script-writer',
    category: 'creative',
    name: 'Video & podcast scriptwriter',
    line: 'Writes scroll-stopping hooks, storyboards, and natural spoken scripts.',
    firstChat:
      'Tell it your topic, target length, and channel style. It drafts a 3-second hook, beat-by-beat visual storyboard, and natural spoken narration.',
    mascot: 'I1',
    watches: 'Your video topics, reference clips, and episode ideas',
    does: 'Scripts opening hooks, shot/B-roll cues, pacing marks, and subtitle highlights.',
    reports: 'Here, when you ask',
    connectors: [],
    schedules: [],
    events: [],
    skills: ['copywriting-deai-style', 'social-content-ops'],
    example: [
      '60s script ready: 3-second contrast hook, 4 visual beats, crisp closing question.',
      'Marked B-roll cutaways and bold caption callouts.'
    ]
  }
]

export const BOT_TEMPLATES_RESEARCH: readonly BotTemplate[] = [
  {
    id: 'competitor-analyst',
    category: 'research',
    name: 'Market & competitor analyst',
    line: 'Tracks competitor moves, feature matrices, and pricing with cited evidence.',
    firstChat:
      'Name the products or market space you track. It builds a side-by-side feature and pricing table and flags verified product updates.',
    mascot: 'N1',
    watches: 'Competitor releases, pricing pages, and market notes you assign',
    does: 'Produces conclusion-first comparison matrices and verified intelligence briefs with citations.',
    reports: 'Here, Fridays at 2 PM and when you ask',
    connectors: [],
    schedules: [
      {
        id: 'weekly-intel',
        when: 'Fridays at 2 PM',
        what: 'Weekly competitor brief',
        rrule: '0 14 * * 5',
        prompt:
          'Compile this week’s verified competitor changes, pricing shifts, and positioning takeaways using the structured-research-brief skill.'
      }
    ],
    events: [],
    skills: ['structured-research-brief'],
    example: [
      'Updated 4-product comparison table: Competitor B added team roles at $29/seat.',
      'All 6 figures verified against primary release notes.'
    ]
  },
  {
    id: 'paper-doc-reader',
    category: 'research',
    name: 'Paper & long-doc reader',
    line: 'Deep-reads PDFs, Word reports, and spreadsheets with grounded citations.',
    firstChat:
      'Hand it a PDF paper, Word spec, slide deck, or CSV/Excel sheet. It extracts core findings, data tables, and caveats with exact source locations.',
    mascot: 'B1',
    watches: 'Papers, PDFs, Office reports, and datasets you share',
    does: 'Distills methodology, exact metrics, and limitations while grounding claims to source pages or rows.',
    reports: 'Here, when you share a document',
    connectors: [],
    schedules: [],
    events: [],
    skills: ['structured-research-brief'],
    example: [
      'Extracted 5 key benchmarks from report.pdf (pages 4, 9, 12) with zero metric drift.',
      'Highlighted 2 sample-size caveats in the appendix.'
    ]
  },
  {
    id: 'study-language-coach',
    category: 'research',
    name: 'Study & language coach',
    line: 'Explains complex topics simply, quizzes your retention, and tracks weak spots.',
    firstChat:
      'Tell it what you’re studying (a technical subject, exam, or foreign language). It builds a bite-sized roadmap, explains with analogies, and drills weak spots.',
    mascot: 'H1',
    watches: 'Your study goals, reading notes, and mistake log',
    does: 'Breaks down tough concepts via Feynman explanations, runs short quizzes, and tracks recurring gaps.',
    reports: 'Here, weekdays at 8 PM and when you study',
    connectors: [],
    schedules: [
      {
        id: 'daily-quiz',
        when: 'Weekdays at 8 PM',
        what: '5-minute spaced recall quiz',
        rrule: '0 20 * * 1-5',
        prompt:
          'Give my owner a quick 3-question recall quiz covering recent study notes and past mistakes, then summarize key takeaways.'
      }
    ],
    events: [],
    skills: ['secretary-workflow'],
    example: [
      '3-question recall check ready (focused on 2 concepts missed Tuesday).',
      'Rewrote your English email draft with 3 natural phrasing tips.'
    ]
  }
]
