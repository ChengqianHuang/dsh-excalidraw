const API_BASE = 'excalidraw/api'
const REQUEST_TIMEOUT = 10000
/**
 * Resolve one host route against the PAGE's own base, never the origin root:
 * a reverse-proxied subpath and Electron's `dsh-app://app/` both break a
 * leading-slash URL. `ctx.betterSidebar.hostRouteUrl` is the same rule, and is
 * preferred when the service is there.
 */
export function resolveHostUrl(ctx, path) {
  const relative = String(path).replace(/^\/+/, '')
  // `ctx.get` must be used, not `ctx.betterSidebar`: cordis throws on a direct
  // read of a service the plugin did not inject, and this runs during apply
  // (font registration) before `ctx.inject(['betterSidebar'])` has fired.
  // Reading the property first would throw even behind `??`.
  const service = typeof ctx?.get === 'function' ? ctx.get('betterSidebar') : undefined
  if (service !== undefined && typeof service.hostRouteUrl === 'function') {
    try {
      const resolved = service.hostRouteUrl(relative)
      if (resolved !== undefined && resolved !== null) {
        return resolved instanceof URL ? resolved : new URL(String(resolved), document.baseURI)
      }
    } catch {
      /* fall through to the base rule */
    }
  }
  const base =
    typeof document !== 'undefined' && typeof document.baseURI === 'string' && document.baseURI !== ''
      ? document.baseURI
      : `${window.location.origin}${window.location.pathname}`
  return new URL(relative, base)
}

export function createRequest(ctx, base) {
  return async (method, path, { params, body, etag, onResponse } = {}) => {
    const relative = base || (typeof document === 'undefined' && !ctx ? '/excalidraw/api' : null)
    const url = relative ? new URL(relative + path, 'http://localhost') : resolveHostUrl(ctx, API_BASE + path)
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT)
    try {
      const target = relative?.startsWith('/') ? url.pathname + url.search : url
      const response = await fetch(target, {
        method,
        credentials: 'same-origin',
        headers: {
          accept: 'application/json',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(etag === undefined ? {} : { 'if-none-match': etag }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      })
      if (response.status === 304) return { notModified: true, etag: response.headers.get('etag') }
      const text = await response.text()
      let payload = null
      if (text !== '') {
        try {
          payload = JSON.parse(text)
        } catch {
          if (response.ok) throw new Error('Invalid JSON response')
        }
      }
      if (!response.ok) {
        const code =
          typeof payload?.error === 'string' && payload.error !== '' ? payload.error : `http-${response.status}`
        const message =
          typeof payload?.message === 'string' && payload.message.trim() !== ''
            ? payload.message.trim()
            : `HTTP ${response.status}`
        throw Object.assign(new Error(message), { code, status: response.status })
      }
      onResponse?.(response)
      return { payload, etag: response.headers.get('etag') }
    } catch (error) {
      if (error?.name === 'AbortError') {
        throw Object.assign(new Error('request timed out'), { code: 'timeout' })
      }
      throw error
    } finally {
      clearTimeout(timer)
    }
  }
}

export function createApi(ctx) {
  const request = createRequest(ctx)
  return {
    rev: (params, etag) => request('GET', '/rev', { params, etag }),
    focus: () => request('GET', '/focus'),
    scenes: (params) => request('GET', '/scenes', { params }),
    scene: (params, etag) => request('GET', '/scene', { params, etag }),
    health: (params) => request('GET', '/health', { params }),
    refresh: (body) => request('POST', '/refresh', { body }),
  }
}
