// Flat 4-dialect tool definitions for Pelago Direct's built-in Controlled Credential Vault Proxy tools (P3-2 & R2-1).
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import {
  isServerToolName,
  PELAGO_DIRECT_SERVER_TOOL_NAMES,
  PELAGO_DIRECT_SERVER_TOOLS
} from './pelago-direct-server-tool-defs'

export const PELAGO_DIRECT_VAULT_TOOL_NAMES = [
  'vault_list_credentials',
  'vault_http_request',
  ...PELAGO_DIRECT_SERVER_TOOL_NAMES
] as const

export type PelagoDirectVaultToolName = (typeof PELAGO_DIRECT_VAULT_TOOL_NAMES)[number]

export function isPelagoDirectVaultToolName(name: string): name is PelagoDirectVaultToolName {
  return name === 'vault_list_credentials' || name === 'vault_http_request' || isServerToolName(name)
}

export function isPelagoDirectVaultProxyToolName(name: string): boolean {
  return name === 'vault_http_request'
}

export const PELAGO_DIRECT_VAULT_TOOLS: readonly ModelFabricIrTool[] = [
  {
    name: 'vault_list_credentials',
    description:
      'List the services your owner saved with a key and the servers you may work on (kind "server"), each with how to use it (howToUse), the address to call (callMethod, callAddress), what runs without asking, and whether it works right now (state; problem says why not); your tool servers stand in toolServers. A service is called with vault_http_request, a server is used with server_run and server_copy. Look here first whenever your owner names a service, also one you know. Holds non-secret metadata for local Credential Archive entries authorized for this employee or department (alias, id, service, login identifier, allowed hosts, auth scheme including Bearer/Header/Dual-Header/OAuth2, GraphQL read-only support, and write permission). Plaintext secrets are NEVER returned.',
    inputSchema: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'vault_http_request',
    description:
      'Execute an authenticated HTTP(S) API request through the local Controlled Credential Proxy. The host injects authorized credentials (Bearer, Custom Header, Dual-Header, Basic, Query, or auto-refreshed OAuth2 access tokens) directly at transport time ONLY to hosts bound on that credential. Supports up to 3 same-allowlist redirects, read-only GraphQL queries, sandboxed multipart file uploads (multipart_fields + upload_files), and automatic safe saving of binary responses (PDF/Office/images/ZIP) to shared deliverables. Plaintext tokens never enter context, logs, or responses.',
    inputSchema: {
      type: 'object',
      properties: {
        credential_ref: {
          type: 'string',
          description: 'Authorized vault credential alias or id from vault_list_credentials (e.g. "github_api" or "v_...").'
        },
        url: {
          type: 'string',
          description: 'Full http(s) URL whose host matches the credential’s bound allowedHosts.'
        },
        method: {
          type: 'string',
          description: 'HTTP method: GET, HEAD, POST, PUT, PATCH, or DELETE (defaults to GET; write methods require owner opt-in, except the callMethod at the callAddress of the credential and pure read-only GraphQL POST queries when enabled).'
        },
        headers: {
          type: 'object',
          description: 'Optional non-sensitive extra HTTP headers (Authorization/Cookie/Host and the credential auth headers are forbidden).'
        },
        body: {
          type: 'string',
          description: 'Optional text/JSON request body for POST/PUT/PATCH/DELETE (max 512 KiB; mutually exclusive with multipart_fields/upload_files).'
        },
        multipart_fields: {
          type: 'object',
          description: 'Optional plain string form fields for multipart/form-data upload (mutually exclusive with body).'
        },
        upload_files: {
          type: 'array',
          description: 'Optional sandboxed workspace/deliverable files to upload via multipart/form-data (max 4 files, 10 MiB each, 20 MiB total; sensitive/executable files blocked).',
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
          description: 'Optional relative/deliverable path to save a binary response (PDF/XLSX/DOCX/image/ZIP); when omitted, binary responses auto-save into your shared deliverables vault-downloads folder.'
        },
        max_chars: {
          type: 'integer',
          description: 'Maximum response text characters returned (default 12000, range 500..24000).'
        }
      },
      required: ['credential_ref', 'url']
    }
  },
  ...PELAGO_DIRECT_SERVER_TOOLS
]
