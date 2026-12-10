const FILE_PLACEHOLDER = /\{file\}/g

/**
 * Quotes a string as one inert shell word: single quotes, with each inner
 * single quote closed, escaped and reopened.
 */
export function quote(text: string): string {
  return `'${text.replaceAll("'", `'\\''`)}'`
}

/**
 * @param command a rule's command
 * @param file the edited file's path
 * @returns the command with each `{file}` replaced by the quoted path
 */
export function commandFor(command: string, file: string): string {
  return command.replace(FILE_PLACEHOLDER, () => quote(file))
}
