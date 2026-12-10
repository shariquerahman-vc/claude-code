/**
 * The tools whose success means Claude changed one file, named by `file_path`.
 */
export const CHECKED_TOOLS = ['Edit', 'Write'] as const

/**
 * How long a check may run when the option is unset or unusable.
 */
export const DEFAULT_TIMEOUT_SECONDS = 60

/**
 * The most seconds a check may be given; the engine allows ten minutes.
 */
export const MAX_TIMEOUT_SECONDS = 600

export const MS_PER_SECOND = 1000

/**
 * The most of a check's output handed to Claude: its end, where failures print.
 */
export const MAX_OUTPUT_CHARS = 4000
