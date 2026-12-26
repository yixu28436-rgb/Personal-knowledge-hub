/**
 * Host entry for Personal Knowledge Hub.
 *
 * The actual implementation lives under lib/host/ so it can be unit-tested
 * without a Cordis context. This file only supplies the Cordis plugin surface.
 */
import { apply as applyHost, inject as hostInject } from './lib/host/plugin.js'

export const name = 'personal-knowledge-hub'
export const inject = hostInject

export function apply(ctx, config) {
  return applyHost(ctx, config)
}
