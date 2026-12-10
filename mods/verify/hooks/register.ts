import type { On, PluginOptions, ProcessRunResult } from 'claude-code'

import {
  CHECKED_TOOLS,
  DEFAULT_TIMEOUT_SECONDS,
  MAX_OUTPUT_CHARS,
  MAX_TIMEOUT_SECONDS,
  MS_PER_SECOND,
} from './limits'
import { type Failure, reportOf, tailOf } from './report'
import { type Rule, parseRules, rulesFor } from './rules'
import { commandFor } from './shell'

/**
 * Runs one shell command line; the hook's own closure over `$.process.run`,
 * since `$` events are only ever called where they are spelled.
 */
type Exec = (line: string) => Promise<ProcessRunResult>

function stringsOf(value: PluginOptions[string] | undefined): readonly string[] {
  return Array.isArray(value)
    ? value.filter((one): one is string => typeof one === 'string')
    : typeof value === 'string' && value !== ''
      ? [value]
      : []
}

function timeoutMsOf(value: PluginOptions[string] | undefined): number {
  const seconds =
    typeof value === 'number' && value > 0
      ? Math.min(value, MAX_TIMEOUT_SECONDS)
      : DEFAULT_TIMEOUT_SECONDS

  return seconds * MS_PER_SECOND
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown error'
}

/**
 * Runs one check through the shell. Resolves with the failure, or undefined
 * when the check passed; a rejected run (timeout, no shell) is a failure too.
 */
async function check(
  exec: Exec,
  rule: Rule,
  file: string,
): Promise<Failure | undefined> {
  try {
    const { exitCode, stdout, stderr } = await exec(
      commandFor(rule.command, file),
    )

    return exitCode === 0
      ? undefined
      : {
          command: rule.command,
          outcome: 'failed',
          exitCode,
          output: tailOf(`${stdout}${stderr}`.trim(), MAX_OUTPUT_CHARS),
        }
  } catch (error: unknown) {
    return {
      command: rule.command,
      outcome: 'errored',
      output: messageOf(error),
    }
  }
}

/**
 * Registers the hooks: after Claude's successful Edit or Write of a file, each
 * check the `commands` option names for the file's extension runs, and what
 * failed rides the tool's result as a note Claude reads and the person does not.
 *
 * @param on the engine's registrar
 * @param options `commands`: entries `extensions: command` (`{file}` is the
 *   edited path, quoted); `timeoutSeconds`: how long a check may run
 */
export function register(on: On, options: PluginOptions): void {
  const { rules, invalid } = parseRules(stringsOf(options.commands))
  const timeoutMs = timeoutMsOf(options.timeoutSeconds)

  if (invalid.length > 0) {
    on('session.start', ($, e, next) => {
      $.ui.log(
        'verify: ignored commands entries not written "extensions: command": ' +
          invalid.join('; '),
      )

      return next(e)
    })
  }

  if (rules.length === 0) {
    return
  }

  on('tool.call', { tool: [...CHECKED_TOOLS] }, async ($, e, next) => {
    const result = await next(e)
    const file = e.file_path

    if (result.deny !== undefined || result.isError || typeof file !== 'string') {
      return result
    }

    const exec: Exec = line =>
      $.process.run(['sh', '-c', line], { timeoutMs })
    const failures: Failure[] = []

    // One at a time: checks often share a build cache or a lock.
    for (const rule of rulesFor(rules, file)) {
      const failure = await check(exec, rule, file)

      if (failure) {
        failures.push(failure)
      }
    }

    const note = reportOf(file, failures)

    return note === undefined
      ? result
      : { ...result, context: [...(result.context ?? []), note] }
  })
}
