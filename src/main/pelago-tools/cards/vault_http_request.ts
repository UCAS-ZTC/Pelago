import { VAULT_HTTP_REQUEST_SHARED_CARD } from '../../../shared/pelago-tools/cards/vault_http_request'
import type { PelagoToolCard } from '../tool-card-types'

export const VAULT_HTTP_REQUEST_CARD = {
  ...VAULT_HTTP_REQUEST_SHARED_CARD,
  group: 'vault' as const,
  model: {
    description:
      'Execute an authenticated HTTP(S) API request through the local Controlled Credential Proxy. The host injects authorized credentials (Bearer, Custom Header, Dual-Header, Basic, Query, or auto-refreshed OAuth2 access tokens) directly at transport time ONLY to hosts bound on that credential. Supports up to 3 same-allowlist redirects, read-only GraphQL queries, sandboxed multipart file uploads (multipart_fields + upload_files), and automatic safe saving of binary responses (PDF/Office/images/ZIP) to shared deliverables. Plaintext tokens never enter context, logs, or responses.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        credential_ref: {
          type: 'string',
          description:
            'Authorized vault credential alias or id from vault_list_credentials (e.g. "github_api" or "v_...").'
        },
        url: {
          type: 'string',
          description: 'Full http(s) URL whose host matches the credential\u2019s bound allowedHosts.'
        },
        method: {
          type: 'string',
          description:
            'HTTP method: GET, HEAD, POST, PUT, PATCH, or DELETE (defaults to GET; write methods require owner opt-in, except the callMethod at the callAddress of the credential and pure read-only GraphQL POST queries when enabled).'
        },
        headers: {
          type: 'object',
          description:
            'Optional non-sensitive extra HTTP headers (Authorization/Cookie/Host and the credential auth headers are forbidden).'
        },
        body: {
          type: 'string',
          description:
            'Optional text/JSON request body for POST/PUT/PATCH/DELETE (max 512 KiB; mutually exclusive with multipart_fields/upload_files).'
        },
        multipart_fields: {
          type: 'object',
          description:
            'Optional plain string form fields for multipart/form-data upload (mutually exclusive with body).'
        },
        upload_files: {
          type: 'array',
          description:
            'Optional sandboxed workspace/deliverable files to upload via multipart/form-data (max 4 files, 10 MiB each, 20 MiB total; sensitive/executable files blocked).',
          items: {
            type: 'object',
            properties: {
              field_name: { type: 'string', description: 'Multipart form field name (e.g. "file").' },
              path: { type: 'string', description: 'Workspace or allowed deliverable file path to upload.' },
              filename: { type: 'string', description: 'Optional upload filename override.' },
              content_type: { type: 'string', description: 'Optional MIME type override.' }
            },
            required: ['field_name', 'path']
          }
        },
        save_response_to: {
          type: 'string',
          description:
            'Optional relative/deliverable path to save a binary response (PDF/XLSX/DOCX/image/ZIP); when omitted, binary responses auto-save into your shared deliverables vault-downloads folder.'
        },
        max_chars: {
          type: 'integer',
          description: 'Maximum response text characters returned (default 12000, range 500..24000).'
        }
      },
      required: ['credential_ref', 'url']
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'vault' as const,
    compactCategory: 'vault' as const,
    untrustedOutput: true,
    managerOnly: false,
    readOnlyCollab: false
  },
  aliases: {
    names: [] as const,
    noFuzzyTarget: true
  },
  cliTier: 'host' as const,
  fromFile: { kind: 'json_object' as const },
  delegationActivity: null,
  backgroundPromotion: {
    promotable: true,
    labelMode: 'default' as const
  },
  toolWordsTranslations: {
    en: 'Connect with a saved key',
    zh: '\u7528\u5df2\u4fdd\u5b58\u7684\u5bc6\u94a5\u8fde\u63a5',
    'zh-Hant': '\u7528\u5df2\u5132\u5b58\u7684\u91d1\u9470\u9023\u7dda'
  }
} satisfies PelagoToolCard
