/** Editor HTTP transport. Diagnostics must never affect a user operation. */
export function createEditorApi(baseUrl) {
  const base = (typeof baseUrl === 'string' && baseUrl.trim()) || '/excalidraw/api'
  // Reporting is a browser affordance; a Node harness has no page to report on.
  const reporting = typeof window !== 'undefined' && typeof window.document === 'object'

  const apiUrl = (path, params) => {
    const search = new URLSearchParams()
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value === undefined || value === null || value === '') continue
      search.set(key, String(value))
    }
    const query = search.toString()
    return `${base}${path}${query === '' ? '' : `?${query}`}`
  }

  async function requestJson(url, init, onResponse) {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(10000) })
    if (response.ok === true) {
      onResponse?.(response)
      return response.json()
    }

    let message, code
    try {
      const body = await response.json()
      code = body?.error
      if (typeof body?.message === 'string') message = body.message.trim()
    } catch {
      // A proxy or an older host may return a non-JSON error page.
    }
    throw Object.assign(new Error(message || `HTTP ${response.status}`), { code, status: response.status })
  }

  function getJson(path, params, onResponse) {
    return requestJson(apiUrl(path, params), { headers: { accept: 'application/json' } }, onResponse)
  }

  async function postJson(path, payload) {
    return requestJson(apiUrl(path), {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(payload),
    })
  }

  /**
   * One line of browser-side truth, appended to
   * `<workspace>/.dsh/excalidraw/client-diagnostic.log` by the host. Nothing
   * user-facing depends on it, and it never throws.
   */
  function sendReport(stage, detail, sessionId) {
    if (reporting !== true) return
    try {
      const body = JSON.stringify({
        sessionId,
        stage,
        detail: typeof detail === 'string' ? detail : JSON.stringify(detail ?? null),
      })
      fetch(`${base}/diagnostic`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
      }).catch(() => {})
    } catch {
      /* diagnostics must never throw */
    }
  }

  return { getJson, postJson, sendReport }
}
