import { FONT_EXTRA_PREFIX } from './fonts.js'
import {
  ApiError,
  writeJson,
  writeFailure,
  urlOf,
  querySession,
  firstText,
  readJsonBody,
  requireMethod,
} from './http.js'
import { SessionError } from '../session.js'

import { appendFile, mkdir } from 'node:fs/promises'
import { join, isAbsolute, relative, sep } from 'node:path'
import { tmpdir } from 'node:os'
export function settingsRoutes(deps, guarded) {
  const { config, resolveSession, resolveToken, storeFor, listFocuses, listExtraFonts, logger } = deps
  const getPromptEnabled =
    typeof deps.getPromptEnabled === 'function' ? deps.getPromptEnabled : () => config.promptSection === true
  const setPromptEnabled = typeof deps.setPromptEnabled === 'function' ? deps.setPromptEnabled : undefined

  async function tokenState() {
    try {
      const { token } = await resolveToken()
      return { configured: typeof token === 'string' && token !== '' }
    } catch {
      return { configured: false }
    }
  }

  function storeLabel(cwd) {
    // `.dsh/excalidraw` when the store lives inside the workspace, otherwise
    // the configured value / absolute root. `path.relative` keeps this correct
    // on Windows, where the old string-prefix check never matched; the label is
    // wire text, so it keeps forward slashes on every platform.
    try {
      const root = storeFor(cwd).root
      const inside = relative(cwd, root)
      if (inside === '') return root
      if (inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside)) return inside.split(sep).join('/')
      return root
    } catch {
      return config.scenesDir
    }
  }

  const health = guarded(async (request, response) => {
    if (!requireMethod(request, response, 'GET')) return
    let revision = 0
    let scenes = 0
    let store = config.scenesDir
    try {
      const target = await resolveSession(querySession(urlOf(request)))
      const listed = await storeFor(target.cwd).listScenes()
      revision = listed.revision
      scenes = listed.scenes.length
      store = storeLabel(target.cwd)
    } catch (error) {
      if (!(error instanceof SessionError)) throw error
      // No conversation to scope to: health is still answerable, it just has
      // no per-workspace store to report yet.
    }
    const { configured } = await tokenState()
    // Never echo credentials or a query string from the configured endpoint.
    const safeUrl = (() => {
      try {
        const parsed = new URL(config.mcpUrl)
        parsed.username = ''
        parsed.password = ''
        parsed.search = ''
        parsed.hash = ''
        return parsed.toString()
      } catch {
        return ''
      }
    })()
    writeJson(response, 200, {
      ok: true,
      revision,
      scenes,
      mcp: { configured, url: safeUrl },
      store,
    })
  })

  /**
   * One line of client-side truth, appended under the scene directory.
   *
   * The browser half cannot reach the Host log, and a tab that never mounts has
   * nothing to show; this route is the only channel that can report "the tab
   * body ran and here is why it failed" while the page is live. It writes no
   * scene state and is bounded by the JSON body limit.
   */
  const diagnostic = guarded(async (request, response) => {
    if (!requireMethod(request, response, 'POST')) return
    const body = await readJsonBody(request)
    // Diagnostics must survive the earliest moment (plugin apply, before any
    // Session is on screen), so a missing session falls back to the OS temp
    // directory instead of refusing the report.
    let file
    let session = 'unknown'
    try {
      const target = await resolveSession(firstText(body.sessionId, body.session, querySession(urlOf(request))))
      session = target.sessionId
      const folder = storeFor(target.cwd).root
      await mkdir(folder, { recursive: true })
      file = join(folder, 'client-diagnostic.log')
    } catch {
      file = join(tmpdir(), 'dsh-excalidraw-client-diagnostic.log')
    }
    const line = JSON.stringify({
      at: new Date().toISOString(),
      session,
      stage: typeof body.stage === 'string' ? body.stage.slice(0, 120) : 'unknown',
      detail: typeof body.detail === 'string' ? body.detail.slice(0, 4000) : (body.detail ?? null),
    })
    await appendFile(file, `${line}\n`, 'utf8')
    writeJson(response, 200, { ok: true, file })
  })

  /**
   * Whether the plugin injects its system-prompt section — the line that tells
   * the model a live canvas sits beside the conversation and how to read it.
   * The editor toolbar's "DSH readable" switch reads and writes it; a write is
   * applied to the running host immediately and persisted in the background.
   */
  const prompt = guarded(async (request, response) => {
    const method = String(request.method ?? 'GET').toUpperCase()
    if (method === 'GET') {
      writeJson(response, 200, { enabled: getPromptEnabled() === true })
      return
    }
    if (method !== 'POST') {
      writeJson(response, 405, { error: 'bad-request', message: 'method not allowed: use GET or POST' })
      return
    }
    const body = await readJsonBody(request)
    if (typeof body.enabled !== 'boolean') throw new ApiError('bad-request', 'the body must carry "enabled": boolean')
    let pending
    if (setPromptEnabled !== undefined) {
      try {
        pending = setPromptEnabled(body.enabled)
      } catch (error) {
        logger?.warn?.(`dsh-excalidraw: could not apply the prompt switch: ${error?.message ?? error}`)
      }
    }
    // Answer before the persistence path may restart the Loader entry.
    writeJson(response, 200, { enabled: getPromptEnabled() === true })
    if (pending !== undefined && typeof pending?.catch === 'function') {
      pending.catch((error) =>
        logger?.warn?.(`dsh-excalidraw: could not persist the prompt switch: ${error?.message ?? error}`),
      )
    }
  })

  // The newest auto-open pointer across every workspace this host has mounted, so
  // the client watcher is not blind to refreshes in another workspace.
  // The fonts the user supplied (config.extraFontsDir), so the client can add
  // @font-face rules for them. Bundled fonts travel in the client bundle.
  const fontsRoute = guarded(async (request, response) => {
    if (!requireMethod(request, response, 'GET')) return
    let extra = []
    try {
      const listed = typeof listExtraFonts === 'function' ? await listExtraFonts(config.extraFontsDir) : { fonts: [] }
      extra = (listed.fonts ?? []).map((font) => ({
        family: font.family,
        file: font.file,
        url: `${FONT_EXTRA_PREFIX}${encodeURIComponent(font.file)}`,
        weight: font.weight,
        style: font.style,
        ...(font.unicodeRange ? { unicodeRange: font.unicodeRange } : {}),
      }))
    } catch (error) {
      writeFailure(response, error, logger)
      return
    }
    writeJson(response, 200, { extra }, { 'cache-control': 'no-store' })
  })

  const focusRoute = guarded(async (request, response) => {
    if (!requireMethod(request, response, 'GET')) return
    let newest = null
    try {
      const entries = typeof listFocuses === 'function' ? await listFocuses() : []
      for (const entry of entries) {
        if (entry === null || typeof entry !== 'object') continue
        if (typeof entry.sessionId !== 'string' || !Number.isFinite(entry.at)) continue
        if (newest === null || entry.at > newest.at) newest = { sessionId: entry.sessionId, at: entry.at }
      }
    } catch (error) {
      writeFailure(response, error, logger)
      return
    }
    writeJson(response, 200, { focus: newest }, { 'cache-control': 'no-store' })
  })

  return { health, diagnostic, prompt, fonts: fontsRoute, focus: focusRoute }
}
