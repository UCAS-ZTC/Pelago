import { PIPELINE_CREATE_SHARED_CARD } from '../../../shared/pelago-tools/cards/pipeline_create'
import type { PelagoToolCard } from '../tool-card-types'

const OWN_TOOLS_SCHEMA = {
  type: 'array',
  description:
    "Tools the owner added themselves (see pipeline_list tools_of). The owner's yes covers exactly the operations named here.",
  items: {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: ['mcp', 'skill', 'program'] },
      name: { type: 'string', description: 'As it is installed.' },
      purpose: { type: 'string', description: 'What the step uses it for.' },
      operations: {
        type: 'array',
        description: 'For mcp: the operations the step may call.',
        items: { type: 'string' }
      },
      must_use: {
        type: 'boolean',
        description: 'The step is not done without it (default: when the task names it).'
      }
    },
    required: ['name', 'purpose']
  }
} as const

export const PIPELINE_CREATE_CARD = {
  ...PIPELINE_CREATE_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      "Hand in the whole plan of a multi-step workflow, new or changed. The owner sees it as a card and nothing runs before they say yes. Use it when several employees hand work on, a step needs checking, or work with the owner's own tools comes back regularly; for a simple timed reminder use the automation schedule command. Ask the owner back at most once, only for what you cannot do without, all questions in one message; put everything else you decided into `assumptions`.",
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        pipeline_id: {
          type: 'string',
          description: 'Only to change a plan or workflow of yours: its id.'
        },
        name: { type: 'string', description: 'Short workflow name.' },
        goal: {
          type: 'string',
          description: 'What the owner gets out of it, in one or two sentences.'
        },
        steps: {
          type: 'array',
          description: '1 to 8 steps in order.',
          items: {
            type: 'object',
            properties: {
              employee: {
                type: 'string',
                description: 'Name of who does it (your own if it is you).'
              },
              title: { type: 'string', description: 'Short step title.' },
              task: { type: 'string', description: 'What to do, written to that employee.' },
              how: {
                type: 'string',
                description: "How to do it, in the owner's words where they gave any."
              },
              tools: {
                type: 'array',
                description:
                  'What it needs: web, browser, files, documents (Word, Excel, PPT, PDF), programs; or only "none" when it just writes or judges text that is already there.',
                items: {
                  type: 'string',
                  enum: ['web', 'browser', 'files', 'documents', 'programs', 'none']
                }
              },
              own_tools: OWN_TOOLS_SCHEMA,
              cautions: {
                type: 'array',
                description: 'What to mind in this step.',
                items: { type: 'string' }
              },
              review: {
                type: 'object',
                description: 'Who checks it and sends it back.',
                properties: {
                  employee: { type: 'string', description: 'Name of who checks.' },
                  criteria: { type: 'string', description: 'What is checked, point by point.' },
                  own_tools: {
                    ...OWN_TOOLS_SCHEMA,
                    description:
                      "The owner's own tools the one who checks calls themself, in the same form."
                  },
                  max_rounds: { type: 'integer', description: 'Tries in all, 1 to 5 (default 3).' },
                  if_still_failing: {
                    type: 'string',
                    enum: ['ask_owner', 'use_last'],
                    description:
                      'After the last try: wait for the owner (default) or keep the last draft.'
                  }
                },
                required: ['employee', 'criteria']
              },
              ask_owner_after: {
                type: 'boolean',
                description: 'Wait for the owner before the next step (default false).'
              }
            },
            required: ['employee', 'task']
          }
        },
        cautions: {
          type: 'array',
          description: 'What to mind in every step.',
          items: { type: 'string' }
        },
        assumptions: {
          type: 'array',
          description: 'What the owner did not say and you decided.',
          items: { type: 'string' }
        },
        questions: {
          type: 'array',
          description: 'Up to 4 short field names the owner fills in before each run.',
          items: { type: 'string' }
        },
        schedule: {
          type: 'string',
          description:
            'When it runs: a 5-field cron (e.g. "0 9 * * 1-5"), or "manual" when somebody starts it.'
        },
        timezone: { type: 'string', description: "IANA name; default this computer's." },
        show_on_home: {
          type: 'boolean',
          description:
            'Show the last result on a card on Home (default true); needs no step of its own.'
        },
        report_in_chat: {
          type: 'boolean',
          description:
            'A short report in this chat after each run (default true); needs no step of its own.'
        }
      },
      required: ['name', 'goal', 'steps', 'assumptions', 'schedule']
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'collab' as const,
    compactCategory: 'pipelines' as const,
    untrustedOutput: false,
    managerOnly: false,
    readOnlyCollab: false
  },
  aliases: {
    names: [] as const,
    noFuzzyTarget: false
  },
  cliTier: 'routine' as const,
  fromFile: null,
  delegationActivity: { kind: 'simple' as const, copyKey: 'toolWorkflow' as const },
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: null
} satisfies PelagoToolCard
