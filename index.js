// DSH / Cordis entry point. Every registration belongs to the host lifecycle.
import zImport from '@deepseek-ai/schemastery'

/** DSH's schemastery default export is callable; tolerate a namespace wrapper. */
const z = typeof zImport === 'function' ? zImport : (zImport?.default ?? zImport)
import { createConfigSchema, resolveConfig } from './lib/config.js'
import { resolveToken } from './lib/token.js'
import { createActiveSceneRegistry } from './lib/active.js'
import { createMcpClient } from './lib/mcp.js'
import { createTools } from './lib/tools.js'
import { listExtraFonts } from './lib/fonts.js'
import { createRoutes } from './lib/routes.js'
import { createWorkspaces } from './lib/host/workspaces.js'
import { registerPrompt } from './lib/host/prompt.js'
import { registerRoutes } from './lib/host/register-routes.js'

/** Plugin identity for cordis rows. */
export const name = 'dsh-excalidraw'

/** Services required before mounting: routes, sessions, browser gate, tools. */
export const inject = ['webServer', 'sessions', 'connection', 'tools']

/**
 * The cordis row schema. DSH's own schemastery is required (not the public
 * package): only DSH's build gives the Loader the field shapes it commits, and
 * a bad row must fail at activation rather than at the first refresh
 * (CONTRACT §1).
 */
export const Config = createConfigSchema(z)

/**
 * Mount the host half.
 *
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {object} [config] - the row's config, already validated by the Loader.
 */
export function apply(ctx, config) {
  const resolved = resolveConfig(config)
  const logger = ctx.logger

  const workspace = createWorkspaces(ctx, resolved)
  const shared = {
    config: resolved,
    resolveToken: () => resolveToken({ configToken: resolved.mcpToken }),
    activeScenes: createActiveSceneRegistry(),
    ...workspace,
    logger,
  }
  const tools = createTools({ ...shared, mcpFactory: createMcpClient })
  const routes = createRoutes({
    ...shared,
    ...registerPrompt(ctx, resolved),
    connection: ctx.connection,
    refresh: tools.refresh,
    listExtraFonts,
  })
  registerRoutes(ctx, resolved, routes)
  // ── Model tools (CONTRACT §4) ──────────────────────────────────────────
  for (const definition of tools.definitions) {
    ctx.effect(() => ctx.tools.register(definition), `dsh-excalidraw: tool ${definition.name}`)
  }

  /** URL without credentials or query, for logs and health. */
  const redactUrl = (value) => {
    try {
      const parsed = new URL(String(value))
      parsed.username = ''
      parsed.password = ''
      parsed.search = ''
      parsed.hash = ''
      return parsed.toString()
    } catch {
      return ''
    }
  }
  logger?.info?.(
    'dsh-excalidraw: host half mounted (scenes %s, MCP endpoint %s)',
    resolved.scenesDir,
    redactUrl(resolved.mcpUrl),
  )
}
