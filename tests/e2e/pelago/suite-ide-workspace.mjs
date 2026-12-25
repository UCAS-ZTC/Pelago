// E2E smoke suite: Cursor-grade IDE/Workspace shell boot & deterministic Fake Upstream BYOK round-trip.
import { existsSync } from 'node:fs'
import path from 'node:path'
import { createCdpSession, launchPelagoWithCdp, startFakeUpstreamServer } from './pelago-cdp-harness.mjs'

async function verifyFakeUpstreamRoundTrip(baseUrl) {
  const healthRes = await fetch(`${baseUrl}/health`)
  const health = await healthRes.json()
  if (!healthRes.ok || !health.ok) {
    throw new Error(`Fake upstream /health failed: ${healthRes.status}`)
  }

  // Non-reasoning model rejecting reasoning_effort proves parameter-safety contract.
  const badParamRes = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer fake-local-key' },
    body: JSON.stringify({
      model: 'gpt-4o',
      reasoning_effort: 'high',
      messages: [{ role: 'user', content: 'hello' }]
    })
  })
  if (badParamRes.status !== 400) {
    throw new Error(`Expected 400 on reasoning_effort for gpt-4o, got ${badParamRes.status}`)
  }

  // SSE streaming chat completion round-trip on loopback.
  const sseRes = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer fake-local-key' },
    body: JSON.stringify({
      model: 'fake-chat',
      stream: true,
      messages: [{ role: 'user', content: 'Pelago workspace smoke ping' }]
    })
  })
  const sseBody = await sseRes.text()
  if (!sseRes.ok || !sseBody.includes('[Pelago-Fake-LLM]') || !sseBody.includes('data: [DONE]')) {
    throw new Error('Fake upstream SSE stream did not return expected Pelago frames.')
  }

  // Simulated 429 rate-limit failover trigger.
  await fetch(`${baseUrl}/__control`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mode: 'rate_limit_once' })
  })
  const limitedRes = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'fake-chat', messages: [{ role: 'user', content: 'retry test' }] })
  })
  if (limitedRes.status !== 429) {
    throw new Error(`Expected 429 from rate_limit_once mode, got ${limitedRes.status}`)
  }
}

export async function runIdeWorkspaceSuite({
  repoRoot = process.cwd(),
  mode = 'static',
  locale = 'zh',
  port = 9222,
  exePath = null
} = {}) {
  const checks = []

  // 1. Verify Pelago IDE shell modules exist.
  const ideFiles = [
    'src/renderer/src/pelago-shell/PelagoIdeCommandCenter.tsx',
    'src/renderer/src/pelago-shell/PelagoIdeEditorStage.tsx',
    'src/renderer/src/pelago-shell/PelagoIdeAgentPanel.tsx'
  ]
  for (const rel of ideFiles) {
    if (!existsSync(path.join(repoRoot, rel))) {
      throw new Error(`Missing Pelago IDE shell component: ${rel}`)
    }
  }
  checks.push('ide-shell-components-present')

  // 2. Verify local deterministic Fake Upstream server (OpenAI chat + SSE + 400 + 429).
  const upstream = await startFakeUpstreamServer(repoRoot, 0)
  try {
    await verifyFakeUpstreamRoundTrip(upstream.baseUrl)
    checks.push(`fake-upstream-roundtrip(requests=${upstream.state.requests.length})`)
  } finally {
    await upstream.close()
  }

  // 3. Optional live Electron CDP workspace shell smoke check.
  if (mode === 'cdp') {
    const launched = await launchPelagoWithCdp({
      repoRoot,
      port,
      locale,
      completedOnboarding: true,
      exePath
    })
    let cdp = null
    try {
      cdp = await createCdpSession(launched.page.webSocketDebuggerUrl)
      const rootInfo = await cdp.evaluate(`(() => ({
        title: document.title,
        interactiveCount: document.querySelectorAll('button, [role="button"], input, textarea').length,
        hasRoot: Boolean(document.getElementById('root')?.childElementCount)
      }))()`)
      if (!rootInfo?.hasRoot || rootInfo.interactiveCount === 0) {
        throw new Error('Pelago workspace shell failed to mount interactive UI.')
      }
      if (cdp.errors.length > 0) {
        throw new Error(`Renderer threw ${cdp.errors.length} exception(s): ${cdp.errors.join('; ')}`)
      }
      checks.push(`cdp-workspace-mounted(controls=${rootInfo.interactiveCount})`)
    } finally {
      cdp?.close()
      await launched.close()
    }
  }

  return { suite: 'workspace', mode, ok: true, checks }
}
