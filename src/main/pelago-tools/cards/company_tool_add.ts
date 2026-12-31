import { COMPANY_TOOL_ADD_SHARED_CARD } from '../../../shared/pelago-tools/cards/company_tool_add'
import type { PelagoToolCard } from '../tool-card-types'

const text = (description: string) => ({ type: 'string', description })

export const COMPANY_TOOL_ADD_CARD = {
  ...COMPANY_TOOL_ADD_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Save a server, web service or tool server your owner gave you, so that the company can use it. ' +
      'Codes such as k3f9a2b7 in their text stand for passwords and keys Pelago keeps: pass the code, never ask for the password. ' +
      'The owner gets one sheet and says yes or no; then it is saved and tried, and you get the result. If something is wrong, the error names the field; correct it and call again.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        draft: {
          type: 'object',
          description:
            'Always: kind, name, forWhom. A computer also: host, port, user, signIn, use, secretRef. A web_service also: method, address, keyGoes, secretRef, withoutAsking. A tool_server also: run.',
          properties: {
            kind: {
              type: 'string',
              enum: ['computer', 'web_service', 'tool_server'],
              description:
                'computer: a server over SSH. web_service: a web address called with a key. tool_server: an MCP server.'
            },
            id: text('Only to change a tool that exists: its id.'),
            name: text('Short name, as people call it.'),
            howToUse: text(
              'For the employees: what it is for, how to call it (body, parameters), what to mind. No password.'
            ),
            forWhom: {
              type: 'object',
              description: 'Everyone unless the owner said otherwise.',
              properties: {
                who: { type: 'string', enum: ['everyone', 'departments', 'employees'] },
                departmentIds: {
                  type: 'array',
                  items: { type: 'string' },
                  description: 'Names or ids.'
                },
                employeeIds: {
                  type: 'array',
                  items: { type: 'string' },
                  description: 'Names or ids.'
                }
              },
              required: ['who']
            },
            secretRef: text('The code of the password or key, such as k3f9a2b7.'),
            host: text('computer: host name or IP address alone.'),
            port: { type: 'integer', description: 'computer: usually 22.' },
            user: text('computer: the account, such as root.'),
            signIn: {
              type: 'string',
              enum: ['password', 'key'],
              description: 'computer: key means a private key.'
            },
            passphraseRef: text(
              'computer: the code of the passphrase of the private key, if it has one.'
            ),
            use: {
              type: 'string',
              enum: ['free', 'ask'],
              description:
                'computer: free when the machine is there for the employees, so nobody is asked; ask when changes on it need the owner.'
            },
            method: {
              type: 'string',
              enum: ['GET', 'POST', 'PUT', 'PATCH'],
              description: 'web_service.'
            },
            address: text('web_service: the full address employees call, without the key.'),
            keyGoes: {
              type: 'object',
              description: 'web_service: how the key is sent, as the documentation says.',
              properties: {
                as: { type: 'string', enum: ['bearer', 'header', 'query', 'basic'] },
                name: text('Of the header or query field, such as x-api-key.'),
                prefix: text('header: a word before the key, if any.'),
                account: text('basic: the account name.')
              },
              required: ['as']
            },
            withoutAsking: {
              type: 'boolean',
              description:
                'web_service: true when this address only looks something up; false when a call costs, sends or changes something.'
            },
            run: {
              type: 'object',
              description:
                'tool_server: by url with url and headers, or by command with command, args, env and maybe cwd. Put the code where the key belongs, such as {"x-api-key":"k3f9a2b7"}.',
              properties: {
                by: { type: 'string', enum: ['url', 'command'] },
                url: { type: 'string' },
                headers: { type: 'object' },
                command: text('The program alone, such as npx.'),
                args: { type: 'array', items: { type: 'string' } },
                env: { type: 'object' },
                cwd: text(
                  'Only for a program that reads its settings from the folder it starts in: the full path of that folder, the same for every employee.'
                )
              },
              required: ['by']
            }
          },
          required: ['kind', 'name', 'forWhom']
        }
      },
      required: ['draft']
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'collab' as const,
    compactCategory: 'vault' as const,
    untrustedOutput: false,
    managerOnly: false,
    readOnlyCollab: false
  },
  aliases: {
    names: [] as const,
    noFuzzyTarget: false
  },
  cliTier: 'host' as const,
  fromFile: { kind: 'json_object_or_wrap' as const, field: 'draft' },
  delegationActivity: null,
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: null
} satisfies PelagoToolCard
