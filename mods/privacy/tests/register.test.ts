import { describe, expect, test, tier } from 'claude-code/testing'

tier('builtin')

describe('register', () => {
  test('a call that holds no address goes to the verdict beneath', async ($, on) => {
    on('tool.check', () => ({ decision: 'allow' }))

    const verdict = await $.tool.check({ tool: 'Bash', input: { command: 'ls -la' } })

    expect(verdict.decision).toBe('allow')
  })
})
