/** One request at a time. A disposer invalidates even a response already in flight. */
export function startPolling(poll) {
  let disposed = false
  let delay = 1500
  const control = {
    stopped: () => disposed,
    setDelay(value) {
      if (Number.isFinite(value)) delay = Math.min(10000, Math.max(500, value))
    },
  }
  async function tick() {
    try {
      if (!disposed && (typeof document === 'undefined' || document.visibilityState === 'visible')) {
        await poll(control)
      }
    } finally {
      if (!disposed) timer = setTimeout(tick, delay)
    }
  }
  let timer = setTimeout(tick, delay)
  return () => {
    disposed = true
    clearTimeout(timer)
  }
}
