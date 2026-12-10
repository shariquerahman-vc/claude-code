import type { On, PluginOptions } from 'claude-code'

import { type Ledger, actualsLine, teamStateOf, withTeam } from './actuals'
import { FALLBACK_MODEL, FORCE_PREFIX, PLUGIN } from './limits'
import { tableOf } from './plan'
import { ROLES, agentTypeOf } from './roles'
import { modelsOf, planFor, teamPromptFor } from './submit'

const COMMAND = 'orchestrate'

/** The team and the models it runs on, for `/orchestrate` with no task. */
function teamText(options: PluginOptions): string {
  const models = modelsOf(options)
  const lines = ROLES.map(
    role => `  ${role.title}: ${models.get(role.key)} (${agentTypeOf(role)})`,
  )

  return [
    'Orchestrator team:',
    ...lines,
    `Run /${COMMAND} <task> for a plan and token estimate, or start a prompt with ${FORCE_PREFIX} to force the team.`,
  ].join('\n')
}

function dryRunText(task: string, options: PluginOptions): string {
  const { classification, estimate: planned } = planFor(task, options)
  const isTeam =
    teamPromptFor({ text: task, originKind: 'composer', hasCommand: false }, options) !==
    undefined
  const verdict = isTeam
    ? 'The team would run.'
    : `The team would not run (start the prompt with ${FORCE_PREFIX} to force it). ` +
      'Estimate if it did:'

  return `${verdict}\nSize: ${classification.size}\n\n${tableOf(planned)}`
}

/**
 * Registers the orchestrator: the six role agents and `/orchestrate` at
 * session start, a heavy coding prompt answered with a team plan and token
 * estimate for the model to follow, and a line of actual usage afterwards.
 *
 * @param on the engine's registrar
 * @param options `mode` (`auto` or `manual`) and the `frontendModel`,
 *   `backendModel` and `qaModel` of the engineers
 */
export function register(on: On, options: PluginOptions): void {
  let isTeamRunning = false
  let ledger: Ledger = new Map()
  // Team agents of earlier runs, which the current run's line leaves out.
  let earlier: ReadonlySet<string> = new Set()

  on('session.start', async ($, e, next) => {
    const models = modelsOf(options)

    for (const role of ROLES) {
      try {
        await $.agent.register({
          name: role.key,
          description: role.description,
          prompt: role.prompt,
          tools: role.tools,
          model: models.get(role.key) ?? FALLBACK_MODEL,
        })
      } catch (error: unknown) {
        $.ui.log(
          `${PLUGIN}: could not register ${role.key}: ` +
            (error instanceof Error ? error.message : 'unknown error'),
        )
      }
    }

    await $.command.register({
      name: COMMAND,
      description: 'Show the agent team, or a plan and token estimate for a task',
      argumentHint: '[task]',
    })

    return next(e)
  })

  on('command.run', { command: COMMAND }, (_$, e) => {
    const task = e.args.trim()

    return { text: task === '' ? teamText(options) : dryRunText(task, options) }
  })

  on('prompt.submit', async ($, e, next) => {
    const team = teamPromptFor(
      {
        text: e.text,
        originKind: e.origin.kind,
        isMeta: e.isMeta,
        hasCommand: e.command !== undefined,
      },
      options,
    )

    if (team === undefined) {
      return next(e)
    }

    // A run still going keeps its ledger: a prompt typed mid-turn joins it.
    const wasRunning = isTeamRunning
    const priorEarlier = earlier

    if (!wasRunning) {
      earlier = new Set(withTeam(new Map(), await $.agent.list()).keys())
      ledger = new Map()
    }

    isTeamRunning = true

    const result = await next({
      ...e,
      text: team.text,
      context: [...(e.context ?? []), team.instructions],
    })

    // A prompt that did not enter (a hook beneath blocked it) starts no team.
    if (result.drop !== undefined) {
      isTeamRunning = wasRunning
      earlier = priorEarlier

      return result
    }

    $.ui.toast(team.summary)

    return result
  })

  // A finished agent leaves $.agent.list() soon, so its usage is kept as it reports.
  on('agent.report', async ($, e, next) => {
    if (isTeamRunning) {
      ledger = withTeam(ledger, await $.agent.list(), earlier)
    }

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const answer = await next(e)

    if (isTeamRunning && e.agentId === undefined) {
      const agents = (await $.agent.list()).filter(one => !earlier.has(one.id))
      const state = teamStateOf(agents)
      ledger = withTeam(ledger, agents)
      const line = state === 'done' ? actualsLine([...ledger.values()]) : undefined

      // A background agent outlives the turn that started it, and a reply that
      // asks a question spawns none yet: keep waiting until a team has run
      // and ended, then report once.
      if (line !== undefined) {
        $.ui.log(line)
        isTeamRunning = false
        ledger = new Map()
      }
    }

    return answer
  })
}
