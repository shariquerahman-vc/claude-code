import { describe, expect, test, tier } from 'claude-code/testing'

tier('user')

import type { On } from 'claude-code'

type Registered = { name: string; model?: string; tools?: readonly string[] }

/**
 * Stands in for the engine beneath the plugin: a session that starts, agents
 * and commands that register (recorded), and a log and toast that go nowhere.
 */
function engine(on: On): Registered[] {
  const registered: Registered[] = []

  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('agent.register', (_$, e) => {
    registered.push(e)

    return { value: { agent: `orchestrator:${e.name}` } as never }
  })
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))

  return registered
}

const SESSION = { cwd: '/repo' } as never

describe('register', () => {
  test('session start registers the six role agents on their models', { options: { backendModel: 'kimi-k2' } }, async ($, on) => {
    const registered = engine(on)

    await $.session.start(SESSION)

    const models = Object.fromEntries(registered.map(one => [one.name, one.model]))

    expect(models).toEqual({
      'product-expert': 'opus',
      'solutions-architect': 'sonnet',
      cto: 'opus',
      'frontend-engineer': 'sonnet',
      'backend-engineer': 'kimi-k2',
      'qa-engineer': 'sonnet',
    })
  })

  test('/orchestrate lists the team', async ($, on) => {
    engine(on)
    await $.session.start(SESSION)

    const { text } = await $.command.run({ command: 'orchestrate', args: '' } as never)

    expect(text).toContain('Product Expert: opus (orchestrator:product-expert)')
    expect(text).toContain('Frontend Engineer: sonnet')
  })

  test('/orchestrate <task> is a dry run that shows the estimate', async ($, on) => {
    engine(on)
    await $.session.start(SESSION)

    const { text } = await $.command.run({
      command: 'orchestrate',
      args: 'Build a login page with a JWT auth API and a users database table',
    } as never)

    expect(text).toContain('The team would run.')
    expect(text).toContain('| Solutions Architect | sonnet |')
  })

  test('/orchestrate says so when the team would not run', async ($, on) => {
    engine(on)
    await $.session.start(SESSION)

    const { text } = await $.command.run({ command: 'orchestrate', args: 'rename a variable' } as never)

    expect(text).toContain('The team would not run')
  })

  test('a prompt a plugin sent is not given the team', async ($, on) => {
    engine(on)
    let seen: readonly string[] | undefined = ['unset']
    on('prompt.submit', (_$, e) => {
      seen = e.context
      return { text: e.text }
    })

    await $.prompt.submit({
      text: 'Build a login page with a JWT auth API and a users database table',
    } as never)

    expect(seen).toBeUndefined()
  })
})
