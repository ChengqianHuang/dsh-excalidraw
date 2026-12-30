import { findFont, listExtraFonts, readExtraFont, readFont } from '../fonts.js'
import { EDITOR_ASSET_PATH, createEditorAssetHandler } from '../editor-assets.js'
import { FONT_EXTRA_PATH, FONT_ROUTE_PATH, ROUTE_PATHS, createExtraFontHandler, createFontHandler } from '../routes.js'

export function registerRoutes(ctx, resolved, routes) {
  const logger = ctx.logger
  // ── HTTP API (CONTRACT §3) ─────────────────────────────────────────────
  // Shipped Excalidraw web fonts are served from the package itself (no CDN,
  // no third-party requests at render time); the client adds the @font-face
  // rules that point here.
  /**
   * Register one route, tolerating an already-mounted path: an aggregating
   * bundle that mounts this plugin twice must log a warning, not fail the web
   * boot (a duplicate prefix throws inside the web server).
   */
  const registerRoute = (route, label) =>
    ctx.effect(() => {
      try {
        return ctx.webServer.register(route)
      } catch (error) {
        logger?.warn?.(
          `dsh-excalidraw: ${label} is already mounted (${error?.message ?? error}); keeping the existing one`,
        )
        return () => {}
      }
    }, `dsh-excalidraw: ${label}`)

  const fontHandler = createFontHandler({ findFont, readFont, connection: ctx.connection, logger })
  registerRoute({ kind: 'prefix', path: FONT_ROUTE_PATH, handler: fontHandler }, 'font route')
  // The Excalidraw editor's own fonts, copied into `assets/excalidraw/` by the
  // build and served under `/excalidraw/editor-assets/`.
  registerRoute(
    {
      kind: 'prefix',
      path: EDITOR_ASSET_PATH,
      handler: createEditorAssetHandler({ connection: ctx.connection, logger }),
    },
    'editor asset route',
  )
  // User-supplied fonts (config.extraFontsDir): the legal way to bring a face the
  // plugin cannot redistribute, e.g. Excalifont.
  if (resolved.extraFontsDir !== '') {
    const extraHandler = createExtraFontHandler({
      dir: resolved.extraFontsDir,
      listExtraFonts,
      readExtraFont,
      connection: ctx.connection,
      logger,
    })
    registerRoute({ kind: 'prefix', path: FONT_EXTRA_PATH, handler: extraHandler }, 'extra font route')
  }

  const routeHandlers = {
    [ROUTE_PATHS.health]: routes.health,
    [ROUTE_PATHS.focus]: routes.focus,
    [ROUTE_PATHS.fonts]: routes.fonts,
    [ROUTE_PATHS.scenes]: routes.scenes,
    [ROUTE_PATHS.scene]: routes.scene,
    [ROUTE_PATHS.history]: routes.history,
    [ROUTE_PATHS.restore]: routes.restore,
    [ROUTE_PATHS.save]: routes.save,
    [ROUTE_PATHS.delete]: routes.remove,
    [ROUTE_PATHS.active]: routes.active,
    [ROUTE_PATHS.diagnostic]: routes.diagnostic,
    [ROUTE_PATHS.rev]: routes.rev,
    [ROUTE_PATHS.refresh]: routes.refresh,
    [ROUTE_PATHS.prompt]: routes.prompt,
  }
  for (const [path, handler] of Object.entries(routeHandlers)) {
    registerRoute({ kind: 'exact', path, handler }, `route ${path}`)
  }
}
