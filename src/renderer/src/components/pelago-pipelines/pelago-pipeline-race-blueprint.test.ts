import { describe, expect, it } from 'vitest'
import { validatePipelineAstStructure } from '../../../../shared/ztc-bots/pelago-pipeline-ast-checks'
import { PELAGO_RACE_PIPELINE_BLUEPRINT } from './pelago-pipeline-race-blueprint'

describe('PELAGO_RACE_PIPELINE_BLUEPRINT heterogeneous defaults & verdict-gate ordering', () => {
  it('assigns distinct heterogeneous tiers/specialties to Racer A vs Racer B and runs race-verdict-gate before upsert_card', () => {
    const ast = PELAGO_RACE_PIPELINE_BLUEPRINT.buildRootNode({
      racerA: 'bot-a',
      racerB: 'bot-b',
      judge: 'bot-judge'
    })
    expect(validatePipelineAstStructure(ast)).toBeNull()
    const parallel = ast.steps[0]
    expect(parallel?.kind).toBe('parallel')
    if (parallel?.kind === 'parallel') {
      const [racerA, racerB] = parallel.branches
      expect(racerA?.kind).toBe('agent_step')
      expect(racerB?.kind).toBe('agent_step')
      if (racerA?.kind === 'agent_step' && racerB?.kind === 'agent_step') {
        expect(racerA.tier).not.toBe(racerB.tier)
        expect(racerA.specialty).not.toBe(racerB.specialty)
      }
    }
    const judge = ast.steps[1]
    const gate = ast.steps[2]
    const publish = ast.steps[3]
    expect(judge?.kind).toBe('agent_step')
    if (judge?.kind === 'agent_step') {
      expect(judge.sinks).toBeUndefined()
    }
    expect(gate?.kind).toBe('gate_step')
    expect(publish?.kind).toBe('agent_step')
    if (publish?.kind === 'agent_step') {
      expect(publish.sinks?.[0]?.kind).toBe('upsert_card')
    }
  })
})
