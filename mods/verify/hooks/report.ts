const TRUNCATED_MARK = '…[truncated]\n'

/**
 * How one check ended: it exited non-zero, or it never completed (it could not
 * start, or the engine stopped it: a timeout rejects the run).
 */
export type Failure =
  | {
      readonly command: string
      readonly outcome: 'failed'
      readonly exitCode: number
      readonly output: string
    }
  | {
      readonly command: string
      readonly outcome: 'errored'
      readonly output: string
    }

/**
 * Keeps the end of long text, where compilers and test runners print what
 * failed.
 */
export function tailOf(text: string, maxChars: number): string {
  return text.length <= maxChars
    ? text
    : TRUNCATED_MARK + text.slice(text.length - maxChars)
}

function lineOf(failure: Failure): string {
  const body = failure.output === '' ? '' : `\n${failure.output}`

  switch (failure.outcome) {
    case 'failed':
      return `\`${failure.command}\` exited ${failure.exitCode}${body}`
    case 'errored':
      return `\`${failure.command}\` could not run: ${failure.output}`
  }
}

/**
 * The note Claude reads after its edit when checks failed.
 *
 * @param file the edited file's path
 * @param failures the checks that did not pass
 * @returns the note, or undefined when nothing failed
 */
export function reportOf(
  file: string,
  failures: readonly Failure[],
): string | undefined {
  return failures.length === 0
    ? undefined
    : [
        `Automatic checks failed after your edit of ${file}. ` +
          'Fix these before reporting the work done:',
        ...failures.map(lineOf),
      ].join('\n\n')
}
