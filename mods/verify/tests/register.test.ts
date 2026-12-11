import type { On } from 'claude-code'
import { describe, expect, test, tier } from 'claude-code/testing'

tier('user')

const COMMANDS = { commands: ['ts: npx tsc --noEmit', 'py: ruff check {file}'] }

type Run = { argv: readonly string[]; cwd?: string; timeoutMs?: number }

/**
 * Answers every process.run with `exitCode`/`stdout`/`stderr`, recording it.
 */
function answering(
  on: On,
  answer: { exitCode: number; stdout?: string; stderr?: string } | Error,
): Run[] {
  const runs: Run[] = []

  on('process.run', (_$, e) => {
    runs.push({ argv: e.argv, ...e.init })

    // A deny rejects the caller's run, as a timeout does.
    return answer instanceof Error
      ? { deny: answer.message }
      : {
          value: {
            exitCode: answer.exitCode,
            stdout: answer.stdout ?? '',
            stderr: answer.stderr ?? '',
            isStdoutTruncated: false,
            isStderrTruncated: false,
          },
        }
  })

  return runs
}

describe('register', () => {
  test('a failing check after an Edit is handed back to Claude', { options: COMMANDS }, async ($, on) => {
    const runs = answering(on, {
      exitCode: 2,
      stdout: 'src/a.ts(3,1): error TS2322',
    })

    on('tool.call', () => ({ result: 'edited', context: ['earlier note'] }))

    const answer = await $.tool.call({ tool: 'Edit', file_path: '/repo/src/a.ts' })

    expect(runs.map(run => run.argv)).toEqual([['sh', '-c', 'npx tsc --noEmit']])
    expect(answer.result).toBe('edited')
    expect(answer.context?.[0]).toBe('earlier note')
    expect(answer.context?.[1]).toContain('/repo/src/a.ts')
    expect(answer.context?.[1]).toContain('`npx tsc --noEmit` exited 2')
    expect(answer.context?.[1]).toContain('error TS2322')
  })

  test('a Write is checked as an Edit is', { options: COMMANDS }, async ($, on) => {
    const runs = answering(on, { exitCode: 1, stderr: 'E501' })

    on('tool.call', () => ({ result: 'written' }))

    const answer = await $.tool.call({ tool: 'Write', file_path: '/repo/a.py', content: 'x' })

    expect(runs.map(run => run.argv)).toEqual([['sh', '-c', "ruff check '/repo/a.py'"]])
    expect(answer.context?.[0]).toContain('E501')
  })

  test('passing checks add nothing for Claude to read', { options: COMMANDS }, async ($, on) => {
    answering(on, { exitCode: 0, stdout: 'all good' })
    on('tool.call', () => ({ result: 'edited' }))

    const answer = await $.tool.call({ tool: 'Edit', file_path: '/repo/src/a.ts' })

    expect(answer.context).toBeUndefined()
  })

  test('a file no rule names runs nothing', { options: COMMANDS }, async ($, on) => {
    const runs = answering(on, { exitCode: 1 })

    on('tool.call', () => ({ result: 'edited' }))
    await $.tool.call({ tool: 'Edit', file_path: '/repo/README.md' })

    expect(runs).toEqual([])
  })

  test('a refused edit runs nothing', { options: COMMANDS }, async ($, on) => {
    const runs = answering(on, { exitCode: 1 })

    on('tool.call', () => ({ deny: 'not allowed' }))

    const answer = await $.tool.call({ tool: 'Edit', file_path: '/repo/src/a.ts' })

    expect(answer.deny).toBe('not allowed')
    expect(runs).toEqual([])
  })

  test('an edit the tool reported as an error runs nothing', { options: COMMANDS }, async ($, on) => {
    const runs = answering(on, { exitCode: 1 })

    on('tool.call', () => ({ result: 'no match', text: 'no match', isError: true }))
    await $.tool.call({ tool: 'Edit', file_path: '/repo/src/a.ts' })

    expect(runs).toEqual([])
  })

  test('shell calls and reads are left alone', { options: COMMANDS }, async ($, on) => {
    const runs = answering(on, { exitCode: 1 })

    on('tool.call', () => ({ result: 'ok' }))
    await $.tool.call({ tool: 'Bash', command: 'ls' })
    await $.tool.call({ tool: 'Read', file_path: '/repo/src/a.ts' })

    expect(runs).toEqual([])
  })

  test('a check that cannot run is reported, not swallowed', { options: COMMANDS }, async ($, on) => {
    answering(on, new Error('timed out after 60000ms'))
    on('tool.call', () => ({ result: 'edited' }))

    const answer = await $.tool.call({ tool: 'Edit', file_path: '/repo/src/a.ts' })

    expect(answer.context?.[0]).toContain('could not run:')
    expect(answer.context?.[0]).toContain('timed out after 60000ms')
  })

  test('the time a check may run is the option, in milliseconds', { options: { ...COMMANDS, timeoutSeconds: 5 } }, async ($, on) => {
    const runs = answering(on, { exitCode: 0 })

    on('tool.call', () => ({ result: 'edited' }))
    await $.tool.call({ tool: 'Edit', file_path: '/repo/src/a.ts' })

    expect(runs[0]?.timeoutMs).toBe(5000)
  })

  test('long output is cut to its end', { options: COMMANDS }, async ($, on) => {
    answering(on, { exitCode: 1, stdout: `${'x'.repeat(10_000)}THE END` })
    on('tool.call', () => ({ result: 'edited' }))

    const answer = await $.tool.call({ tool: 'Edit', file_path: '/repo/src/a.ts' })

    expect(answer.context?.[0]).toContain('THE END')
    expect(answer.context?.[0]?.length).toBeLessThan(5000)
  })

  test('with no commands set nothing runs', async ($, on) => {
    const runs = answering(on, { exitCode: 1 })

    on('tool.call', () => ({ result: 'edited' }))
    await $.tool.call({ tool: 'Edit', file_path: '/repo/src/a.ts' })

    expect(runs).toEqual([])
  })

  test('an entry that is not "extensions: command" is told to the person at start', { options: { commands: ['oops', 'ts: tsc'] } }, async ($, on) => {
    const lines: string[] = []

    on('session.start', (_$, e) => ({ cwd: e.cwd }))
    on('ui.log', (_$, e) => {
      lines.push(e.text)

      return { value: undefined }
    })

    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/repo' })

    expect(lines.join('\n')).toContain('oops')
  })
})
