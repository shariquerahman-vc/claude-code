/**
 * One check: the file extensions it applies to, and the shell command to run.
 */
export type Rule = {
  readonly extensions: readonly string[]
  readonly command: string
}

export type ParsedRules = {
  readonly rules: readonly Rule[]
  /** The entries that were not `extensions: command`, as written. */
  readonly invalid: readonly string[]
}

// What a file extension may be written as; anything else before the first
// colon means the entry is a bare command that happens to hold one.
const EXTENSION_PATTERN = /^[a-z0-9_+-]+$/

function parseEntry(entry: string): Rule | undefined {
  const colon = entry.indexOf(':')

  if (colon === -1) {
    return undefined
  }

  const extensions = entry
    .slice(0, colon)
    .split(',')
    .map(one => one.trim().replace(/^\./, '').toLowerCase())
    .filter(one => one !== '')
  const command = entry.slice(colon + 1).trim()

  return extensions.length === 0 ||
    command === '' ||
    !extensions.every(one => EXTENSION_PATTERN.test(one))
    ? undefined
    : { extensions, command }
}

/**
 * Parses the `commands` option. Only the first colon splits an entry, so a
 * command may hold colons of its own.
 *
 * @param entries the option's entries, each `extensions: command`
 * @returns the rules, and the entries that could not be read
 */
export function parseRules(entries: readonly string[]): ParsedRules {
  const parsed = entries.map(entry => ({ entry, rule: parseEntry(entry) }))

  return {
    rules: parsed.flatMap(one => (one.rule ? [one.rule] : [])),
    invalid: parsed.filter(one => !one.rule).map(one => one.entry),
  }
}

/**
 * @param path the edited file's path
 * @returns the file's extension, lowercased, or undefined when it has none
 */
export function extensionOf(path: string): string | undefined {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')

  return dot <= 0 ? undefined : name.slice(dot + 1).toLowerCase()
}

/**
 * @param rules every rule
 * @param path the edited file's path
 * @returns the rules whose extensions include the file's, in the order given
 */
export function rulesFor(
  rules: readonly Rule[],
  path: string,
): readonly Rule[] {
  const extension = extensionOf(path)

  return extension === undefined
    ? []
    : rules.filter(rule => rule.extensions.includes(extension))
}
