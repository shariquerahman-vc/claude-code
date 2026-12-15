#!/usr/bin/env node
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { loadConfig, type Config } from './config.ts'
import { hasKey, isKeychainAvailable, resolveKeys, storeKey, type ResolvedKeys } from './keychain.ts'
import { modelPickerOf } from './picker.ts'
import { createRouter } from './server.ts'
import { stopRouter } from './stop.ts'
import { runSetup, SETUP_USAGE } from './wizard.ts'

const LISTEN_HOST = '127.0.0.1'
const DEFAULT_CONFIG = join(homedir(), '.config', 'claude-model-router', 'config.json')
const TOOL_ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const COMMANDS = ['serve', 'picker', 'check', 'port', 'setup', 'stop']
const USAGE = `usage: model-router <serve|picker|check|port|setup|stop> [--config <path>]

  setup   add a provider's model: config, Keychain key, /model menu, launcher (model-router setup --help)
  stop    stop the running router, so the next claude-models starts it with new keys or config
  serve   run the router on 127.0.0.1 (the launcher starts it for you)
  picker  print the "modelPicker" block to add to ~/.claude/settings.json
  check   validate the config and say where each API key comes from
  port    print the port the router listens on

config: --config, else $MODEL_ROUTER_CONFIG, else ${DEFAULT_CONFIG}`

function configPathOf(args: readonly string[]): string {
  const flag = args.indexOf('--config')
  const fromFlag = flag === -1 ? undefined : args[flag + 1]

  return fromFlag ?? process.env.MODEL_ROUTER_CONFIG ?? DEFAULT_CONFIG
}

function missingKeys(keys: ResolvedKeys): readonly string[] {
  return [...keys.sources].filter(([, source]) => source === 'missing').map(([name]) => name)
}

function check(config: Config, keys: ResolvedKeys): number {
  const states = { env: 'set', keychain: 'set (Keychain)', missing: 'not set' }

  for (const model of config.models) {
    const state = states[keys.sources.get(model.apiKeyEnv) ?? 'missing']

    process.stdout.write(`${model.id} → ${model.baseUrl} (${model.upstreamModel}), key ${model.apiKeyEnv}: ${state}\n`)
  }

  return missingKeys(keys).length === 0 ? 0 : 1
}

function serve(config: Config, keys: ResolvedKeys): number | undefined {
  const token = process.env.MODEL_ROUTER_TOKEN

  if (token === undefined || token === '') {
    process.stderr.write('model-router: MODEL_ROUTER_TOKEN is not set; start the router with bin/claude-models\n')

    return 1
  }

  for (const name of missingKeys(keys)) {
    process.stderr.write(`model-router: warning: ${name} is not set; its models will answer with an error\n`)
  }

  const server = createRouter({
    config,
    env: keys.env,
    token,
    log: line => process.stderr.write(`${new Date().toISOString()} ${line}\n`),
  })

  server.on('error', error => {
    process.stderr.write(`model-router: cannot listen on ${LISTEN_HOST}:${config.port}: ${error.message}\n`)
    process.exit(1)
  })
  server.listen(config.port, LISTEN_HOST, () => {
    process.stderr.write(
      `model-router: listening on http://${LISTEN_HOST}:${config.port} ` +
        `(${config.models.length} third-party model(s); everything else → ${config.anthropicBaseUrl})\n`,
    )
  })

  const stop = (): void => {
    server.close(() => process.exit(0))
  }

  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)

  return undefined
}

function setup(args: readonly string[]): Promise<number> {
  const configDir = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude')

  return runSetup(args, {
    configPath: configPathOf(args),
    settingsPath: join(configDir, 'settings.json'),
    binDir: join(homedir(), '.local', 'bin'),
    root: TOOL_ROOT,
    env: process.env,
    isTty: process.stdin.isTTY === true,
    keychain: { available: isKeychainAvailable(), has: name => hasKey(name), store: name => storeKey(name) },
    stop: port => stopRouter(port),
    log: line => process.stdout.write(`${line}\n`),
  })
}

async function stop(config: Config): Promise<number> {
  const result = await stopRouter(config.port)
  const notes = {
    stopped: 'stopped; the next claude-models starts a fresh one',
    'not-running': 'not running',
    'not-ours': `something that cannot prove it is your router answers on port ${config.port}; left alone`,
    'still-running': `still running after SIGTERM; check: lsof -i tcp:${config.port}`,
  }

  process.stdout.write(`model-router: ${notes[result]}\n`)

  return result === 'stopped' || result === 'not-running' ? 0 : 1
}

async function main(args: readonly string[]): Promise<number | undefined> {
  const command = args[0] ?? 'serve'

  if (!COMMANDS.includes(command)) {
    process.stderr.write(`${USAGE}\n`)

    return 2
  }

  if (command === 'setup') {
    if (args.includes('--help') || args.includes('-h')) {
      process.stdout.write(`${SETUP_USAGE}\n`)

      return 0
    }

    return setup(args.slice(1))
  }

  const config = await loadConfig(configPathOf(args))

  switch (command) {
    case 'picker':
      process.stdout.write(`${JSON.stringify(modelPickerOf(config.models), null, 2)}\n`)

      return 0
    case 'port':
      process.stdout.write(`${config.port}\n`)

      return 0
    case 'check':
      return check(config, resolveKeys(config, process.env))
    case 'stop':
      return stop(config)
    default:
      return serve(config, resolveKeys(config, process.env))
  }
}

main(process.argv.slice(2)).then(
  code => {
    if (code !== undefined) {
      process.exitCode = code
    }
  },
  (error: unknown) => {
    process.stderr.write(`model-router: ${(error as Error).message}\n`)
    process.exitCode = 1
  },
)
