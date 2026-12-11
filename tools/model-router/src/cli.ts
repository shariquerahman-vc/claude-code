#!/usr/bin/env node
import { homedir } from 'node:os'
import { join } from 'node:path'

import { loadConfig, type Config } from './config.ts'
import { modelPickerOf } from './picker.ts'
import { createRouter } from './server.ts'

const LISTEN_HOST = '127.0.0.1'
const DEFAULT_CONFIG = join(homedir(), '.config', 'claude-model-router', 'config.json')
const USAGE = `usage: model-router <serve|picker|check|port> [--config <path>]

  serve   run the router on 127.0.0.1 (the launcher starts it for you)
  picker  print the "modelPicker" block to add to ~/.claude/settings.json
  check   validate the config and say which API keys are set
  port    print the port the router listens on

config: --config, else $MODEL_ROUTER_CONFIG, else ${DEFAULT_CONFIG}`

function configPathOf(args: readonly string[]): string {
  const flag = args.indexOf('--config')
  const fromFlag = flag === -1 ? undefined : args[flag + 1]

  return fromFlag ?? process.env.MODEL_ROUTER_CONFIG ?? DEFAULT_CONFIG
}

function missingKeys(config: Config): readonly string[] {
  return [...new Set(config.models.map(model => model.apiKeyEnv))].filter(name => !process.env[name])
}

function check(config: Config): number {
  const missing = new Set(missingKeys(config))

  for (const model of config.models) {
    const state = missing.has(model.apiKeyEnv) ? 'not set' : 'set'

    process.stdout.write(`${model.id} → ${model.baseUrl} (${model.upstreamModel}), key ${model.apiKeyEnv}: ${state}\n`)
  }

  return missing.size === 0 ? 0 : 1
}

function serve(config: Config): number | undefined {
  const token = process.env.MODEL_ROUTER_TOKEN

  if (token === undefined || token === '') {
    process.stderr.write('model-router: MODEL_ROUTER_TOKEN is not set; start the router with bin/claude-models\n')

    return 1
  }

  for (const name of missingKeys(config)) {
    process.stderr.write(`model-router: warning: ${name} is not set; its models will answer with an error\n`)
  }

  const server = createRouter({
    config,
    env: process.env,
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

async function main(args: readonly string[]): Promise<number | undefined> {
  const command = args[0] ?? 'serve'

  if (!['serve', 'picker', 'check', 'port'].includes(command)) {
    process.stderr.write(`${USAGE}\n`)

    return 2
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
      return check(config)
    default:
      return serve(config)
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
