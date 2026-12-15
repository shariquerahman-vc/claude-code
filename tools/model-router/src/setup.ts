import { chmod, copyFile, lstat, mkdir, readFile, readlink, rename, stat, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { parseConfig, type Config } from './config.ts'
import type { PickerOption } from './picker.ts'

const PRIVATE_FILE = 0o600
const PRIVATE_DIR = 0o700
const JSON_INDENT = 2
export const SETTINGS_BACKUP_SUFFIX = '.model-router.bak'

type Fields = Readonly<Record<string, unknown>>

function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The config with `entry` added, or replacing the model with the same id.
 * Every other model and top-level field is kept.
 *
 * @throws Error listing every problem when the result is not a valid config
 */
export function mergeConfig(existing: unknown, entry: Fields): { readonly raw: Fields; readonly config: Config } {
  if (existing !== undefined && !(isFields(existing) && Array.isArray(existing.models))) {
    throw new Error('the existing config is not an object with a "models" array; fix or move it first')
  }

  const base: Fields = existing ?? { models: [] }
  const others = (base.models as readonly unknown[]).filter(model => !(isFields(model) && model.id === entry.id))
  const raw = { ...base, models: [...others, entry] }
  const result = parseConfig(raw)

  if (!result.ok) {
    throw new Error(`the config would have problems:\n  - ${result.errors.join('\n  - ')}`)
  }

  return { raw, config: result.config }
}

/**
 * Claude Code settings with the router's `modelPicker` rows added or updated.
 * Rows for other models and every other setting are kept.
 *
 * @throws Error when the settings are not a JSON object
 */
export function mergePicker(settings: unknown, rows: readonly PickerOption[]): Fields {
  if (settings !== undefined && !isFields(settings)) {
    throw new Error('the Claude Code settings file is not a JSON object')
  }

  const base: Fields = settings ?? {}
  const picker: Fields = isFields(base.modelPicker) ? base.modelPicker : {}
  const current = Array.isArray(picker.options) ? (picker.options as readonly unknown[]) : []
  const ours = new Set(rows.map(row => row.model))
  const kept = current.filter(row => !(isFields(row) && ours.has(String(row.model))))

  return { ...base, modelPicker: { ...picker, options: [...kept, ...rows] } }
}

/**
 * Reads a JSON file, or returns undefined when there is none.
 *
 * @throws Error naming the file when it cannot be read or parsed
 */
export async function readJson(path: string): Promise<unknown> {
  let text: string

  try {
    text = await readFile(path, 'utf8')
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined
    }

    throw new Error(`cannot read ${path}: ${(error as Error).message}`)
  }

  try {
    return JSON.parse(text)
  } catch (error: unknown) {
    throw new Error(`${path} is not valid JSON (${(error as Error).message}); fix it first, nothing was changed`)
  }
}

/** Writes beside the target, then renames, so a crash never leaves half a file. */
async function writeAtomically(path: string, text: string, mode: number): Promise<void> {
  const temp = `${path}.${process.pid}.tmp`

  await writeFile(temp, text, { mode })
  await chmod(temp, mode)
  await rename(temp, path)
}

/** Writes the router config: the file `600`, its folder `700`. */
export async function writeConfig(path: string, raw: Fields): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: PRIVATE_DIR })
  await writeAtomically(path, `${JSON.stringify(raw, null, JSON_INDENT)}\n`, PRIVATE_FILE)
}

/**
 * Writes Claude Code settings, first copying the old file to
 * `<path>.model-router.bak` and keeping its permissions.
 *
 * @returns the backup's path, or undefined when there was no file to back up
 */
export async function writeSettings(path: string, settings: Fields): Promise<string | undefined> {
  const mode = await stat(path).then(
    info => info.mode & 0o777,
    () => undefined,
  )
  const backup = mode === undefined ? undefined : `${path}${SETTINGS_BACKUP_SUFFIX}`

  if (backup !== undefined) {
    await copyFile(path, backup)
  }

  await mkdir(dirname(path), { recursive: true })
  await writeAtomically(path, `${JSON.stringify(settings, null, JSON_INDENT)}\n`, mode ?? PRIVATE_FILE)

  return backup
}

export type LinkResult = { readonly link: string; readonly state: 'created' | 'present' | 'blocked' }

/** Links `link` to `target`, never replacing a file or a link to somewhere else. */
async function linkOne(link: string, target: string): Promise<LinkResult> {
  const existing = await lstat(link).catch(() => undefined)

  if (existing === undefined) {
    await symlink(target, link)

    return { link, state: 'created' }
  }

  const pointsHere = existing.isSymbolicLink() && (await readlink(link)) === target

  return { link, state: pointsHere ? 'present' : 'blocked' }
}

/** Puts `claude-models` and `model-router` in `binDir`, pointing into `root`. */
export async function installLinks(binDir: string, root: string): Promise<readonly LinkResult[]> {
  await mkdir(binDir, { recursive: true })

  return [
    await linkOne(join(binDir, 'claude-models'), join(root, 'bin', 'claude-models')),
    await linkOne(join(binDir, 'model-router'), join(root, 'src', 'cli.ts')),
  ]
}
