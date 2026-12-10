import type { ProviderModel } from './config.ts'

export type Route =
  | { readonly kind: 'anthropic' }
  | { readonly kind: 'provider'; readonly model: ProviderModel }

const ANTHROPIC: Route = { kind: 'anthropic' }

/**
 * Where a request goes: to the provider of a configured id (matched exactly),
 * else to Anthropic, which is where every Claude model and anything unknown goes.
 */
export function routeOf(models: readonly ProviderModel[], model: string | undefined): Route {
  const found = model === undefined ? undefined : models.find(one => one.id === model)

  return found === undefined ? ANTHROPIC : { kind: 'provider', model: found }
}
