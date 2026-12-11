import type { Classification } from './classify'
import type { Estimate } from './estimate'
import { agentTypeOf } from './roles'

/** `12345` as `12k`, `800` as `800`. */
export function formatTokens(count: number): string {
  return count < 1_000 ? String(count) : `${Math.round(count / 1_000)}k`
}

/** The one line the person sees when the team is triggered. */
export function summaryOf(estimate: Estimate): string {
  return (
    `Orchestrator: ${estimate.rows.length} agents · ` +
    `~${formatTokens(estimate.total)} tokens ` +
    `(${formatTokens(estimate.low)}–${formatTokens(estimate.high)})`
  )
}

/** The estimate as a markdown table, for the person and the coordinator. */
export function tableOf(estimate: Estimate): string {
  const lines = estimate.rows.map(
    ({ role, model, inputTokens, outputTokens, totalTokens }) =>
      `| ${role.title} | ${model} | ${formatTokens(inputTokens)} | ${formatTokens(outputTokens)} | ${formatTokens(totalTokens)} |`,
  )

  return [
    '| Role | Model | Input | Output | Total |',
    '| --- | --- | ---: | ---: | ---: |',
    ...lines,
    `| Coordinator (main thread) | session's | | | ${formatTokens(estimate.coordinatorTokens)} |`,
    `| **Estimate** | | | | **~${formatTokens(estimate.total)}** (${formatTokens(estimate.low)}–${formatTokens(estimate.high)}) |`,
  ].join('\n')
}

const PHASES: readonly (readonly string[])[] = [
  ['product-expert'],
  ['solutions-architect'],
  ['cto'],
  ['frontend-engineer', 'backend-engineer'],
  ['qa-engineer'],
  ['cto'],
]

const PHASE_NOTES = [
  'requirements and acceptance criteria',
  'design and the contracts between front end and back end',
  'review the design: APPROVE, or CHANGES REQUIRED (send it back to the architect, once)',
  'implement against the contracts, in parallel',
  'tests against the acceptance criteria',
  'sign off the finished work against the requirements',
]

/** The phases that apply, in order, with the roles the task needs. */
function phasesFor(estimate: Estimate): readonly string[] {
  const types = new Map(
    estimate.rows.map(({ role }) => [role.key as string, agentTypeOf(role)]),
  )

  return PHASES.flatMap((keys, index) => {
    const present = keys.flatMap(key => {
      const type = types.get(key)
      return type === undefined ? [] : [type]
    })

    return present.length === 0
      ? []
      : [`${index + 1}. ${present.join(' + ')}: ${PHASE_NOTES[index]}`]
  })
}

/**
 * What the main model reads beside the prompt. It carries no text of the
 * prompt, only the plan, so the person's words are not copied or reshaped.
 */
export function instructionsOf(
  classification: Classification,
  estimate: Estimate,
): string {
  return [
    '<orchestrator>',
    `This request was classified as heavy coding work (${classification.size}). ` +
      'Run it as a team of specialist subagents, not alone. Use the Agent tool ' +
      'with these subagent_type values, one phase at a time, agents of the same ' +
      'phase in parallel:',
    ...phasesFor(estimate),
    '',
    'Each agent sees none of this conversation: write every brief to stand ' +
      'alone (goal, constraints, relevant files, what earlier phases decided). ' +
      'You coordinate and report; do not do their work yourself. If a role ' +
      'fails because its model is unavailable, run it again once with the ' +
      'Agent tool\'s model set to "sonnet".',
    '',
    'Before the first agent, show the person this token estimate, as is:',
    tableOf(estimate),
    '</orchestrator>',
  ].join('\n')
}
