import { createSceneController } from './controller.mjs'

/** SessionEditor keys each controller by DSH session, including its last pending save. */
export function createUseEditorScene(React, transport) {
  const { useEffect, useRef, useSyncExternalStore } = React
  return function useEditorScene({ initialSlug, sessionId, library, t }) {
    const translate = useRef(t)
    translate.current = t
    const ref = useRef(null)
    ref.current ??= createSceneController({
      initialSlug,
      sessionId,
      library,
      transport,
      t: (key) => translate.current(key),
    })
    const controller = ref.current
    const view = useSyncExternalStore(controller.subscribe, controller.getSnapshot)
    useEffect(controller.start, [controller])
    const active = view.body?.slug
    useEffect(() => {
      if (!active || !sessionId) return
      transport.postJson('/active', { session: sessionId, slug: active, name: active }).catch(() => {})
    }, [active, sessionId])

    return {
      ...view,
      apiRef: controller.apiRef,
      onChange: (elements) => controller.onChange(elements, view.slug),
      switchTo: controller.switchTo,
      tidyDiagram: controller.tidyDiagram,
      createScene: controller.createScene,
      removeScene: controller.removeScene,
      restoreScene: controller.restoreScene,
      onReload: controller.onReload,
    }
  }
}
