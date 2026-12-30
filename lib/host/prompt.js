export function registerPrompt(ctx, resolved) {
  // ── System-prompt switch ───────────────────────────────────────────────
  // The section tells the model that a live canvas sits beside the conversation
  // and how to read it. It used to be unconditional; the editor's "DSH readable"
  // switch now owns it, and the choice persists in the row's config when the
  // profile allows a write (a write restarts the row, which re-reads the value).
  let promptEnabled = resolved.promptSection === true
  const promptListeners = new Set()
  const persistPrompt = async (enabled) => {
    const editor = typeof ctx.get === 'function' ? ctx.get('configEditor') : undefined
    if (editor === undefined || typeof editor.entries !== 'function' || typeof editor.edit !== 'function') return false
    let entries = []
    try {
      entries = editor.entries() ?? []
    } catch {
      return false
    }
    const ours = (candidate) => {
      const id = String(candidate?.id ?? candidate?.options?.id ?? '')
      const name = String(candidate?.options?.name ?? candidate?.name ?? '')
      return id === 'excalidraw' || name === 'dsh-excalidraw-plus' || name === 'dsh-excalidraw'
    }
    const entry = entries.find(ours)
    if (entry === undefined) return false
    await editor.edit(entry, (current) => ({ ...current, promptSection: enabled === true }))
    return true
  }
  const setPromptEnabled = (enabled) => {
    promptEnabled = enabled === true
    for (const listener of promptListeners) {
      try {
        listener(promptEnabled)
      } catch {
        // One listener failing must not keep the switch from applying.
      }
    }
    return persistPrompt(promptEnabled)
  }

  // ── Model context ──────────────────────────────────────────────────────
  // The editor tab is the only place that knows which scene is on screen, so
  // the prompt names the tool that asks it, and the tool answers from the
  // browser report instead of the newest file. The section is switchable: the
  // toolbar's "DSH readable" toggle registers and unregisters it live.
  if (typeof ctx.inject === 'function') {
    ctx.inject(['systemPrompt'], (promptCtx) => {
      let dispose = null
      const sync = (enabled) => {
        if (dispose !== null) {
          try {
            dispose()
          } catch {
            // The section was already released with the service.
          }
          dispose = null
        }
        if (enabled !== true) return
        dispose = promptCtx.effect(
          () =>
            promptCtx.systemPrompt.section({
              name: 'dsh-excalidraw:canvas',
              order: 90,
              text:
                'A live Excalidraw editor sits beside this conversation. It shows one scene at a time and saves every change to ' +
                '`<workspace>/.dsh/excalidraw/<slug>.excalidraw`. When the user asks what you can see on their canvas, which drawing they mean, or ' +
                'to describe or inspect what they drew, call `excalidraw_current`: it returns the scene the editor is showing right now plus a ' +
                'compact element summary (types, texts, positions). Do not guess from file timestamps — the newest file is not necessarily the ' +
                'one on screen.',
            }),
          'dsh-excalidraw: canvas prompt',
        )
      }
      sync(promptEnabled)
      promptListeners.add(sync)
      promptCtx.effect(
        () => () => {
          promptListeners.delete(sync)
          if (dispose !== null) {
            try {
              dispose()
            } catch {
              // Already released.
            }
            dispose = null
          }
        },
        'dsh-excalidraw: canvas prompt switch',
      )
    })
  }

  return { getPromptEnabled: () => promptEnabled, setPromptEnabled }
}
