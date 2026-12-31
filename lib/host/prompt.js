// Registration is shared by the DSH host. Its text is resolved separately for
// every assembly, including an empty result to supersede an earlier opt-in.
const CANVAS_HINT =
  'For questions about this conversation’s Excalidraw canvas, call excalidraw_current. ' +
  'Check active before describing the scene. Do not infer the open drawing from timestamps.'

export function registerPrompt(ctx) {
  const enabled = new Set()
  let available = false
  ctx.inject?.(['systemPrompt'], (promptCtx) => {
    promptCtx.effect(() => {
      const dispose = promptCtx.systemPrompt.section({
        name: 'dsh-excalidraw:canvas',
        order: 90,
        text(context) {
          const session = context?.session
          const id = session?.id ?? session?.header?.id
          return id && enabled.has(id) ? CANVAS_HINT : ''
        },
      })
      available = true
      return () => {
        available = false
        enabled.clear()
        dispose()
      }
    }, 'dsh-excalidraw: session canvas hint')
  })

  return {
    getPromptEnabled: (sessionId) => available && enabled.has(sessionId),
    setPromptEnabled(sessionId, value) {
      if (available && value) enabled.add(sessionId)
      else enabled.delete(sessionId)
    },
  }
}
