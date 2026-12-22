// Flat 4-dialect tool definitions for Pelago Direct's built-in Controlled Credential Vault Proxy tools (P3-2).
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'

export const PELAGO_DIRECT_VAULT_TOOL_NAMES = [
  'vault_list_credentials',
  'vault_http_request'
] as const

export type PelagoDirectVaultToolName = (typeof PELAGO_DIRECT_VAULT_TOOL_NAMES)[number]

export function isPelagoDirectVaultToolName(name: string): name is PelagoDirectVaultToolName {
  return name === 'vault_list_credentials' || name === 'vault_http_request'
}

export function isPelagoDirectVaultProxyToolName(name: string): boolean {
  return name === 'vault_http_request'
}

export const PELAGO_DIRECT_VAULT_TOOLS: readonly ModelFabricIrTool[] = [
  {
    name: 'vault_list_credentials',
    description:
      'List non-secret metadata for local Credential Archive entries authorized for this employee or department (alias, id, service, login identifier, allowed hosts, auth scheme, and proxy availability). Plaintext secrets are NEVER returned.',
    inputSchema: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'vault_http_request',
    description:
      'Execute an authenticated HTTP(S) API request through the local Controlled Credential Proxy. The host injects the authorized secret directly at transport time ONLY to hosts explicitly bound on that credential; plaintext tokens never enter context, logs, or responses, redirects are blocked, and responses are scrubbed & injection-fenced.',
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
          description: 'HTTP method: GET, HEAD, POST, PUT, PATCH, or DELETE (defaults to GET; write methods require owner opt-in).'
        },
        headers: {
          type: 'object',
          description: 'Optional non-sensitive extra HTTP headers (Authorization/Cookie/Host and the credential auth header are forbidden).'
        },
        body: {
          type: 'string',
          description: 'Optional request body string (e.g. JSON payload) for POST/PUT/PATCH/DELETE (max 512 KiB).'
        },
        max_chars: {
          type: 'integer',
          description: 'Maximum response body characters returned (default 12000, range 500..24000).'
        }
      },
      required: ['credential_ref', 'url']
    }
  }
]
