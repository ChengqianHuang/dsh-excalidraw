import { createRequest } from '../shared/api.mjs'

/** Editor requests keep the response headers for per-scene version checks. */
export function createEditorApi(baseUrl, ctx) {
  const request = createRequest(ctx, baseUrl?.trim())
  const reporting = typeof window !== 'undefined' && typeof window.document === 'object'

  async function getJson(path, params, onResponse) {
    return (await request('GET', path, { params, onResponse })).payload
  }

  async function postJson(path, body) {
    return (await request('POST', path, { body })).payload
  }

  function sendReport(stage, detail, sessionId) {
    if (!reporting) return
    postJson('/diagnostic', {
      sessionId,
      stage,
      detail: typeof detail === 'string' ? detail : JSON.stringify(detail ?? null),
    }).catch(() => {})
  }

  return { getJson, postJson, sendReport }
}
