// Unit tests for IDE Vault Proxy policy classification & native-chat tool line labels (R2-1).
import { describe, expect, it } from 'vitest'
import { nativeChatToolLineLabel } from '../../shared/native-chat/tools/native-chat-tool-line-label'
import { classifyWebAndVaultDirectToolPolicy } from './pelago-direct-vault-policy'

describe('classifyWebAndVaultDirectToolPolicy (R2-1)', () => {
  const baseCtx = {
    permissionMode: 'ask' as const,
    interactionMode: 'default' as const,
    alwaysAllowed: new Set<string>(),
    isBotSession: false,
    actsForOwner: true,
    vaultProxyEnabled: true
  }

  it('produces distinct approvalKeys for distinct read-only GraphQL queries and ignores non-string headers safely', () => {
    const v1 = classifyWebAndVaultDirectToolPolicy(
      'vault_http_request',
      {
        credential_ref: 'linear_api',
        url: 'https://api.linear.app/graphql',
        method: 'POST',
        headers: { 'Content-Type': 123, 'X-Trace': 'a1' },
        body: JSON.stringify({ query: 'query { viewer { id } }' })
      },
      baseCtx
    )
    const v2 = classifyWebAndVaultDirectToolPolicy(
      'vault_http_request',
      {
        credential_ref: 'linear_api',
        url: 'https://api.linear.app/graphql',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: 'query { users { nodes { email } } }' })
      },
      baseCtx
    )
    expect(v1?.decision).toBe('ask')
    expect(v2?.decision).toBe('ask')
    if (v1?.decision === 'ask' && v2?.decision === 'ask') {
      expect(v1.approvalKey).not.toBe(v2.approvalKey)
    }
  })

  it('includes Headers, Multipart fields, Uploads, and Save response to in IDE ask detail and ignores empty multipart_fields', () => {
    const emptyMp = classifyWebAndVaultDirectToolPolicy(
      'vault_http_request',
      {
        credential_ref: 'github_api',
        url: 'https://api.github.com/user',
        method: 'GET',
        multipart_fields: {}
      },
      { ...baseCtx, isBotSession: true }
    )
    expect(emptyMp?.decision).toBe('allow')

    const richAsk = classifyWebAndVaultDirectToolPolicy(
      'vault_http_request',
      {
        credential_ref: 'feishu_openapi',
        url: 'https://open.feishu.cn/open-apis/drive/v1/files/upload_all',
        method: 'POST',
        headers: { 'X-Request-Id': 'req-99' },
        multipart_fields: { parent_type: 'explorer', file_name: 'Q4.pdf' },
        upload_files: [{ field_name: 'file', path: 'deliverables/Q4.pdf' }],
        save_response_to: 'deliverables/receipt.json'
      },
      baseCtx
    )
    expect(richAsk?.decision).toBe('ask')
    if (richAsk?.decision === 'ask') {
      expect(richAsk.detail).toContain('Headers: X-Request-Id: req-99')
      expect(richAsk.detail).toContain('Multipart fields: parent_type=explorer, file_name=Q4.pdf')
      expect(richAsk.detail).toContain('Uploads: deliverables/Q4.pdf')
      expect(richAsk.detail).toContain('Save response to: deliverables/receipt.json')
    }
  })
})

describe('nativeChatToolLineLabel for vault tools (R2-1)', () => {
  it('strips embedded user:pass@ in partial URLs and renders [upload] / [download] tags', () => {
    const label = nativeChatToolLineLabel({
      type: 'tool-call',
      callId: 'call-1',
      name: 'vault_http_request',
      state: 'completed',
      input: {
        credential_ref: 'feishu_openapi',
        method: 'POST',
        url: 'https://user:secret_pass@open.feishu.cn/open-apis/drive/v1/files?token=abc', // ztc-privacy-allow
        upload_files: [{ field_name: 'file', path: 'a.pdf' }],
        save_response_to: 'deliverables/out.pdf'
      }
    })
    expect(label.target).toContain('open.feishu.cn/open-apis/drive/v1/files')
    expect(label.target).toContain('[upload]')
    expect(label.target).toContain('[download]')
    expect(label.target).not.toContain('secret_pass')
    expect(label.target).not.toContain('token=abc')
  })
})
