// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PelagoA2aTokensSection } from './PelagoA2aTokensSection'

afterEach(cleanup)

describe('PelagoA2aTokensSection', () => {
  it('never leaks visible one-time rawToken from header Copy Pairing Summary while Pairing + Token includes it', () => {
    const copied: string[] = []
    const fakeToken = ['plg', 'a2a', '0123456789abcdef0123456789abcdef'].join('_')
    render(
      <PelagoA2aTokensSection
        tokens={[]}
        tokenLabel=""
        visibleMintedToken={{
          tokenId: 'tok_1',
          label: 'Legal AI',
          rawToken: fakeToken,
          allowedSkillIds: ['pipe_audit']
        }}
        cardUrl="https://a2a.example.com/.well-known/agent-card.json"
        endpointUrl="https://a2a.example.com/a2a"
        exposedSkills={[
          { id: 'pipe_audit', name: 'Audit Skill' },
          { id: 'pipe_secret', name: 'Internal Secret Skill' }
        ]}
        busy={false}
        offline={false}
        onTokenLabelChange={() => {}}
        onMintToken={() => {}}
        onDismissMinted={() => {}}
        onCopyText={(val) => copied.push(val)}
        onRevokeToken={() => {}}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /copy pairing summary/i }))
    expect(copied[0]).toContain('https://a2a.example.com/.well-known/agent-card.json')
    expect(copied[0]).not.toContain(fakeToken)

    fireEvent.click(screen.getByRole('button', { name: /pairing \+ token/i }))
    expect(copied[1]).toContain(fakeToken)
    expect(copied[1]).toContain('Exposed Skills: pipe_audit')
    expect(copied[1]).not.toContain('pipe_secret')
  })

  it('mints least-privilege tokens with scoped skill allowlists and rejects invalid quotas', () => {
    const onMint = vi.fn()
    render(
      <PelagoA2aTokensSection
        tokens={[]}
        tokenLabel="Finance Team"
        visibleMintedToken={null}
        cardUrl="http://127.0.0.1:47835/.well-known/agent-card.json"
        endpointUrl="http://127.0.0.1:47835/a2a"
        exposedSkills={[
          { id: 'pipe_a', name: 'Risk Audit' },
          { id: 'pipe_b', name: 'Daily Brief' }
        ]}
        busy={false}
        offline={false}
        onTokenLabelChange={() => {}}
        onMintToken={onMint}
        onDismissMinted={() => {}}
        onCopyText={() => {}}
        onRevokeToken={() => {}}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /configure token scope/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Risk Audit' }))
    fireEvent.change(screen.getByLabelText(/max requests/i), { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: /mint token/i }))
    expect(onMint).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText(/max requests/i), { target: { value: '25' } })
    fireEvent.change(screen.getByLabelText(/max cost/i), { target: { value: '0.5' } })
    fireEvent.click(screen.getByRole('button', { name: /mint token/i }))

    expect(onMint).toHaveBeenCalledWith({
      label: 'Finance Team',
      allowedSkillIds: ['pipe_a'],
      maxRequestsPerHour: 25,
      maxCostUsdPerRun: 0.5
    })
  })
})
