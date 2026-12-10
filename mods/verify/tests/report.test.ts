import { describe, expect, test, tier } from 'claude-code/testing'

import { reportOf, tailOf } from '../hooks/report'

tier('user')

describe('report', () => {
  test('keeps short text whole', () => {
    expect(tailOf('abc', 10)).toBe('abc')
  })

  test('keeps the end of long text, where failures usually print', () => {
    expect(tailOf('0123456789', 4)).toBe('…[truncated]\n6789')
  })

  test('is undefined when every check passed', () => {
    expect(reportOf('/r/a.ts', [])).toBeUndefined()
  })

  test('names the file, each failed command, its exit code and output', () => {
    const text = reportOf('/r/a.ts', [
      { command: 'tsc', outcome: 'failed', exitCode: 2, output: 'a.ts(1,1): error' },
      { command: 'lint', outcome: 'errored', output: 'timed out after 60000ms' },
    ])

    expect(text).toContain('/r/a.ts')
    expect(text).toContain('`tsc` exited 2')
    expect(text).toContain('a.ts(1,1): error')
    expect(text).toContain('`lint` could not run: timed out after 60000ms')
  })

  test('says so when a command could not be started', () => {
    const text = reportOf('/r/a.ts', [
      { command: 'nope', outcome: 'errored', output: 'spawn failed' },
    ])

    expect(text).toContain('`nope` could not run: spawn failed')
  })
})
