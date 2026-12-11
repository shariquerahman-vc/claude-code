import { describe, expect, test, tier } from 'claude-code/testing'

import { actualsLine, teamStateOf, withTeam } from '../hooks/actuals'
import { classify } from '../hooks/classify'
import { estimate } from '../hooks/estimate'
import {
  PHASES,
  PHASE_NOTES,
  PHASE_TITLES,
  formatTokens,
  instructionsOf,
  phasesOf,
  summaryOf,
  tableOf,
} from '../hooks/plan'
import { ROLES, rolesFor } from '../hooks/roles'

tier('user')

const MODELS = new Map(ROLES.map(role => [role.key as string, role.defaultModel]))
const TASK = 'Build a login page with a JWT auth API and a users database table'

describe('plan', () => {
  test('formats tokens in thousands', () => {
    expect(formatTokens(800)).toBe('800')
    expect(formatTokens(12_400)).toBe('12k')
  })

  test('summarises the team and the range on one line', () => {
    const line = summaryOf(estimate(ROLES, MODELS, 'medium', 0))

    expect(line).toBe('Orchestrator: 6 agents · ~289k tokens (173k–520k)')
  })

  test('tables every role and the total', () => {
    const table = tableOf(estimate(ROLES, MODELS, 'medium', 0))

    expect(table).toContain('| Solutions Architect | sonnet |')
    expect(table).toContain('| CTO | opus |')
    expect(table).toContain('**~289k**')
  })

  test('orders the phases and runs the engineers together', () => {
    const text = instructionsOf(classify(TASK), estimate(ROLES, MODELS, 'medium', 0))

    expect(text).toContain('1. orchestrator:product-expert')
    expect(text).toContain('4. orchestrator:frontend-engineer + orchestrator:backend-engineer')
    expect(text).toContain('6. orchestrator:cto')
    expect(text.indexOf('orchestrator:solutions-architect')).toBeLessThan(
      text.indexOf('orchestrator:qa-engineer'),
    )
  })

  test('leaves a missing engineer out of the phases', () => {
    const roles = ROLES.filter(role => role.area !== 'frontend')
    const text = instructionsOf(classify(TASK), estimate(roles, MODELS, 'medium', 0))

    expect(text).not.toContain('frontend-engineer')
    expect(text).toContain('4. orchestrator:backend-engineer')
  })

  test('never copies the prompt into the instructions', () => {
    const text = instructionsOf(classify(TASK), estimate(ROLES, MODELS, 'medium', 0))

    expect(text).not.toContain('JWT')
  })

  test('sums actual usage of this plugin\'s agents by role', () => {
    const usage = (input: number, output: number) => [
      { input_tokens: input, output_tokens: output, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    ]
    const line = actualsLine([
      { id: 'a1', type: 'orchestrator:cto', usage: usage(20_000, 2_000) },
      { id: 'a2', type: 'orchestrator:cto', usage: usage(10_000, 1_000) },
      { id: 'a3', type: 'orchestrator:qa-engineer', usage: usage(40_000, 5_000) },
      { id: 'a4', type: 'Explore', usage: usage(99_000, 1_000) },
    ])

    expect(line).toBe('Orchestrator actual: ~78k tokens (cto 33k, qa-engineer 45k)')
  })

  test('has no actuals line when no team agent ran', () => {
    expect(actualsLine([{ id: 'a5', type: 'Explore' }])).toBeUndefined()
    expect(actualsLine([])).toBeUndefined()
  })

  test('the team is busy while any of its agents runs or waits', () => {
    expect(teamStateOf([])).toBe('none')
    expect(teamStateOf([{ id: 'a6', type: 'Explore', status: 'running' }])).toBe('none')
    expect(
      teamStateOf([
        { id: 'a7', type: 'orchestrator:cto', status: 'completed' },
        { id: 'a8', type: 'orchestrator:qa-engineer', status: 'running' },
      ]),
    ).toBe('busy')
    expect(teamStateOf([{ id: 'a9', type: 'orchestrator:cto', status: 'waiting' }])).toBe('busy')
  })

  test('the team is done once every agent has ended', () => {
    expect(
      teamStateOf([
        { id: 'a10', type: 'orchestrator:cto', status: 'completed' },
        { id: 'a11', type: 'orchestrator:qa-engineer', status: 'failed' },
        { id: 'a12', type: 'orchestrator:product-expert', status: 'killed' },
      ]),
    ).toBe('done')
  })

  test('keeps an agent\'s usage after it leaves the list', () => {
    const usage = [
      { input_tokens: 9_000, output_tokens: 1_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    ]
    const seen = withTeam(new Map(), [
      { id: 'p1', type: 'orchestrator:product-expert', status: 'completed', usage },
      { id: 'x1', type: 'Explore', usage },
    ])
    const later = withTeam(seen, [
      { id: 'a1', type: 'orchestrator:solutions-architect', status: 'completed', usage },
    ])

    expect([...later.keys()]).toEqual(['p1', 'a1'])
    expect(actualsLine([...later.values()])).toBe(
      'Orchestrator actual: ~20k tokens (product-expert 10k, solutions-architect 10k)',
    )
  })

  test('a later reading of the same agent replaces the earlier one', () => {
    const one = (output: number) => [
      { input_tokens: 0, output_tokens: output, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    ]
    const first = withTeam(new Map(), [{ id: 'p1', type: 'orchestrator:cto', usage: one(1_000) }])
    const second = withTeam(first, [{ id: 'p1', type: 'orchestrator:cto', usage: one(5_000) }])

    expect(actualsLine([...second.values()])).toBe('Orchestrator actual: ~5k tokens (cto 5k)')
    expect(first.get('p1')?.usage?.[0]?.output_tokens).toBe(1_000)
  })

  test('leaves an earlier run\'s agents out of the ledger', () => {
    const usage = [
      { input_tokens: 5_000, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    ]
    const ledger = withTeam(
      new Map(),
      [
        { id: 'old', type: 'orchestrator:cto', status: 'completed', usage },
        { id: 'new', type: 'orchestrator:qa-engineer', status: 'completed', usage },
      ],
      new Set(['old']),
    )

    expect([...ledger.keys()]).toEqual(['new'])
  })
})

describe('phasesOf', () => {
  test('has a title and a note for each of the six phases', () => {
    expect(PHASE_TITLES).toHaveLength(PHASES.length)
    expect(PHASE_NOTES).toHaveLength(PHASES.length)
  })

  test('lists all six phases for the full team, by their place among the six', () => {
    const phases = phasesOf(estimate(ROLES, MODELS, 'medium', 0))

    expect(phases.map(phase => phase.number)).toEqual([0, 1, 2, 3, 4, 5])
    expect(phases.map(phase => phase.title)).toEqual([
      'Product', 'Architect', 'CTO review', 'Implement', 'QA', 'Sign-off',
    ])
    expect(phases[3]?.roles).toEqual(['frontend-engineer', 'backend-engineer'])
  })

  test('drops the engineer a one-sided task does not need, and keeps the phase', () => {
    const phases = phasesOf(estimate(rolesFor(['backend']), MODELS, 'medium', 0))

    expect(phases[3]?.roles).toEqual(['backend-engineer'])
  })
})
