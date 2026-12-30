import { createPlugin } from './client.mjs'
import { createEditorPlugin } from './editor/plugin.mjs'

/** One DSH module owns both surfaces. The SDK loader is invoked by the editor only. */
export function createClient(React, options) {
  const viewer = createPlugin(React)
  const editor = createEditorPlugin(React, options)
  return {
    inject: ['slots', 'locale', 'sidebarRightTabs'],
    __test: { ...viewer.__test, editor: editor.__test },
    apply(ctx) {
      viewer.apply(ctx)
      editor.apply(ctx)
    },
  }
}
