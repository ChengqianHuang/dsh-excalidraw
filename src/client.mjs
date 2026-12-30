import { createApi } from './shared/api.mjs'
import { fontFaceRule, injectFontFaces, fetchExtraFonts, ensureStyles } from './viewer/styles.mjs'
import {
  base64Of,
  parseUnicodeRange,
  matchesUnicodeRange,
  fontCharacters,
  exportFonts,
  embeddedFontCss,
  fontNotice,
  rootTagEnd,
  injectIntoRoot,
  withMetadata,
  withStyle,
  pngInput,
  exportArtifacts,
  downloadSvg,
  downloadPng,
  renderSafely,
} from './viewer/export.mjs'
import { pickSceneSlug, followTarget, parseScene, formatClock } from './viewer/scene.mjs'
import {
  wheelZoomFactor,
  wheelIntent,
  zoomAt,
  panBy,
  screenToScene,
  sceneToScreen,
  selectionBounds,
  marqueeRect,
  geometryScreenBox,
  fitScaleFor,
} from './viewer/viewport.mjs'
import { createSceneCanvas } from './viewer/canvas.mjs'
import { LOCALE_NS, DICT, LITERAL_FALLBACK, createTranslate } from './viewer/locale.mjs'
import { createUseScene } from './viewer/use-scene.mjs'

export function createPlugin(React) {
  const h = React.createElement
  const { useState, useEffect, useMemo, useRef, useCallback } = React
  const TAB_TYPE = 'excalidraw'
  const FOCUS_POLL = 6000
  // The plugin's own translate seat, created once in apply; components never
  // register the locale namespace during a render.
  let pluginTranslate = null
  const SceneCanvas = createSceneCanvas(React)
  const useScene = createUseScene(React)
  /** The plugin context, captured for the native slot component (props carry only sessionId). */
  let nativeCtx = null

  /**
   * The "Excalidraw" conversation view: the same scene, rendered on DSH's own slot
   * surface, so the plugin is useful without better-sidebar. Props are the slot
   * injection (`sessionId`); everything else comes from the captured context.
   */
  /**
   * What DSH's `viewRequest` means for this view: the conversation component
   * receives `{ view, focus }` plus `completeViewRequest`, and a view that
   * ignores its own request leaves the switch pending. Only our own id counts.
   */
  function nativeViewRequestAction(viewRequest) {
    if (viewRequest === null || typeof viewRequest !== 'object') return null
    if (viewRequest.view !== TAB_TYPE && viewRequest.view !== 'excalidraw') return null
    return { follow: true }
  }

  /** Apply a view request to the scene state (separated so it is testable). */
  function settleViewRequest(viewRequest, actions) {
    if (nativeViewRequestAction(viewRequest) === null) return false
    if (typeof actions?.unpin === 'function') actions.unpin()
    if (typeof actions?.completeViewRequest === 'function') actions.completeViewRequest()
    return true
  }

  function NativeDesignView({ sessionId, viewRequest, completeViewRequest }) {
    const lastViewRequestRef = useRef(null)
    const ctx = nativeCtx
    const api = useMemo(() => createApi(ctx), [ctx])
    const t = useMemo(() => pluginTranslate ?? createTranslate(ctx), [ctx])
    const scope = useMemo(() => ({ sessionId }), [sessionId])
    const tab = useScene(api, scope, true)
    const rendered = useMemo(() => renderSafely(tab.scene), [tab.scene])
    const [exportError, setExportError] = useState(null)
    // An agent refresh asks the UI to show the scene it just wrote: follow the
    // newest one and settle the request so DSH's view switch completes.
    useEffect(() => {
      if (viewRequest === lastViewRequestRef.current) return
      if (viewRequest === null || viewRequest === undefined) return
      lastViewRequestRef.current = viewRequest
      settleViewRequest(viewRequest, { unpin: tab.unpin, completeViewRequest })
    }, [viewRequest, tab, completeViewRequest])
    const failed = tab.error !== null && tab.error !== undefined
    const subtitle =
      tab.status === 'ready' && tab.scene !== null
        ? `${tab.slug ?? 'architecture'} · ${tab.scene.elements.length} ${t('elements')}`
        : tab.status === 'empty'
          ? t('noScene')
          : tab.status === 'error'
            ? t('error')
            : t('loading')
    const doExport = async (kind) => {
      if (rendered === null || rendered.svg === '') return
      setExportError(null)
      try {
        const artifacts = await exportArtifacts(ctx, tab.scene, rendered)
        if (kind === 'svg') await downloadSvg(tab.slug ?? 'excalidraw-scene', artifacts.svg)
        else await downloadPng(tab.slug ?? 'excalidraw-scene', artifacts.png)
      } catch (error) {
        setExportError(String(error?.message ?? error))
      }
    }
    return h(
      'div',
      { className: 'dsh-xcal dsh-xcal-native' },
      h(
        'div',
        { className: 'dsh-xcal-head' },
        h(
          'div',
          { className: 'dsh-xcal-titles' },
          h('div', { className: 'dsh-xcal-title' }, t('title')),
          h('div', { className: 'dsh-xcal-sub' }, subtitle),
        ),
        h(
          'div',
          { className: 'dsh-xcal-tools' },
          h('span', { className: 'dsh-xcal-grow' }),
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-xcal-btn',
              title: t('exportSvgTitle'),
              disabled: rendered === null || rendered.svg === '',
              onClick: () => doExport('svg'),
            },
            t('exportSvg'),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-xcal-btn',
              disabled: rendered === null || rendered.svg === '',
              onClick: () => doExport('png'),
            },
            t('exportPng'),
          ),
        ),
      ),
      h(SceneCanvas, { rendered, scene: tab.scene, t, error: tab.error, status: tab.status }),
      h(
        'div',
        { className: 'dsh-xcal-foot' },
        h('span', { className: `dsh-xcal-dot${failed || exportError !== null ? ' error' : ''}` }),
        h(
          'span',
          { title: tab.error ?? exportError ?? '' },
          failed
            ? `${tab.error !== null && tab.error !== undefined ? t('error') : t('exportFailed')}: ${String(tab.error ?? exportError ?? '').slice(0, 80)}`
            : t('readonly'),
        ),
      ),
    )
  }
  function DesignTab({ ctx, store, scope, visible }) {
    const api = useMemo(() => createApi(ctx), [ctx])
    const t = useMemo(() => pluginTranslate ?? createTranslate(ctx), [ctx])
    // The host owns the poll interval (config.pollIntervalMs) and the auto-open
    // decision (config.autoOpen); both reach the client through /rev and focus.
    const tab = useScene(api, scope, visible)
    const rendered = useMemo(() => renderSafely(tab.scene), [tab.scene])
    const [exportError, setExportError] = useState(null)
    const [exporting, setExporting] = useState(false)
    const canExport = rendered !== null && rendered.svg !== '' && !exporting
    const fileName = tab.slug ?? 'excalidraw-scene'

    const doExport = useCallback(
      async (kind) => {
        if (!canExport) return
        setExportError(null)
        setExporting(true)
        try {
          // Both formats go through the self-contained SVG: a downloaded file (and
          // the <img> the PNG path draws) is a separate document where the page's
          // @font-face rules do not apply, so the fonts have to be embedded.
          const artifacts = await exportArtifacts(ctx, tab.scene, rendered)
          if (kind === 'svg') await downloadSvg(fileName, artifacts.svg)
          else await downloadPng(fileName, artifacts.png)
        } catch (error) {
          setExportError(String(error?.message ?? error))
        } finally {
          setExporting(false)
        }
      },
      [canExport, ctx, fileName, rendered, tab.scene],
    )

    const subtitle =
      tab.status === 'ready' && tab.scene !== null
        ? `${tab.slug ?? 'architecture'} · ${tab.scene.elements.length} ${t('elements')}`
        : tab.status === 'empty'
          ? t('noScene')
          : tab.status === 'error'
            ? t('error')
            : t('loading')

    const failed = tab.status === 'error' || (tab.error !== null && tab.error !== undefined) || exportError !== null
    return h(
      'div',
      { className: 'dsh-xcal' },
      h(
        'div',
        { className: 'dsh-xcal-head' },
        h(
          'div',
          { className: 'dsh-xcal-titles' },
          h('div', { className: 'dsh-xcal-title' }, t('title')),
          h('div', { className: 'dsh-xcal-sub' }, subtitle),
        ),
        tab.revision === undefined ? null : h('span', { className: 'dsh-xcal-rev' }, `rev ${tab.revision}`),
      ),
      h(
        'div',
        { className: 'dsh-xcal-tools' },
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-xcal-btn dsh-xcal-btn-primary',
            title: tab.status === 'empty' ? t('emptyHint') : t('refreshTitle'),
            disabled: tab.refreshing || tab.status === 'empty',
            onClick: () => tab.refresh(tab.slug),
          },
          t('refresh'),
        ),
        tab.items.length > 1
          ? h(
              'select',
              {
                className: 'dsh-xcal-select',
                value: tab.slug ?? '',
                onChange: (event) => {
                  tab.pick(event.target.value)
                },
              },
              tab.items.map((entry) => h('option', { key: entry.slug, value: entry.slug }, entry.name ?? entry.slug)),
            )
          : null,
        tab.status === 'empty'
          ? h(
              'button',
              {
                type: 'button',
                className: 'dsh-xcal-btn',
                title: t('emptyHint'),
                onClick: () => tab.unpin(),
              },
              t('follow'),
            )
          : null,
        h('span', { className: 'dsh-xcal-grow' }),
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-xcal-btn',
            title: t('exportSvgTitle'),
            disabled: !canExport,
            onClick: () => doExport('svg'),
          },
          t('exportSvg'),
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-xcal-btn',
            title: t('exportPngTitle'),
            disabled: !canExport,
            onClick: () => doExport('png'),
          },
          t('exportPng'),
        ),
        h('span', { className: 'dsh-xcal-rev' }, t('readonly')),
      ),
      h(SceneCanvas, { rendered, scene: tab.scene, t, error: tab.error, status: tab.status }),
      h(
        'div',
        { className: 'dsh-xcal-foot' },
        h('span', { className: `dsh-xcal-dot${failed ? ' error' : ''}` }),
        h(
          'span',
          { title: tab.error ?? exportError ?? '' },
          tab.status === 'empty'
            ? t('noScene')
            : failed
              ? `${tab.error !== null && tab.error !== undefined ? t('error') : t('exportFailed')}: ${String(tab.error ?? exportError ?? '').slice(0, 60)}`
              : tab.updatedAt !== undefined
                ? `${t('updated')} ${formatClock(tab.updatedAt)}`
                : tab.status === 'ready'
                  ? `${tab.scene?.elements.length ?? 0} ${t('elements')}`
                  : t('loading'),
        ),
      ),
    )
  }

  /* ------------------------------------------------------------------ */
  /* the file viewer                                                     */
  /* ------------------------------------------------------------------ */

  function FileScene({ ctx, content, path, title }) {
    const t = useMemo(() => pluginTranslate ?? createTranslate(ctx), [ctx])
    const scene = useMemo(() => parseScene(content ?? ''), [content])
    const rendered = useMemo(() => renderSafely(scene), [scene])
    const label = title ?? path?.split('/').pop() ?? 'scene'
    const [viewerError, setViewerError] = useState(null)
    const stem = (path?.split('/').pop() ?? 'scene').replace(/\.excalidraw(\.json)?$/i, '')
    return h(
      'div',
      { className: 'dsh-xcal' },
      h(
        'div',
        { className: 'dsh-xcal-head' },
        h(
          'div',
          { className: 'dsh-xcal-titles' },
          h('div', { className: 'dsh-xcal-title' }, label),
          h(
            'div',
            { className: 'dsh-xcal-sub' },
            scene === null ? t('error') : `${scene.elements.length} ${t('elements')}`,
          ),
        ),
      ),
      h(
        'div',
        { className: 'dsh-xcal-tools' },
        h('span', { className: 'dsh-xcal-grow' }),
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-xcal-btn',
            title: t('exportSvgTitle'),
            disabled: rendered === null || rendered.svg === '',
            onClick: async () => {
              setViewerError(null)
              try {
                const artifacts = await exportArtifacts(ctx, scene, rendered)
                await downloadSvg(stem, artifacts.svg)
              } catch (error) {
                setViewerError(String(error?.message ?? error))
              }
            },
          },
          t('exportSvg'),
        ),
      ),
      h(SceneCanvas, {
        rendered,
        scene,
        t,
        error: viewerError,
        status: scene === null ? 'error' : 'ready',
      }),
      h(
        'div',
        { className: 'dsh-xcal-foot' },
        h('span', { className: `dsh-xcal-dot${viewerError !== null ? ' error' : ''}` }),
        h(
          'span',
          { title: viewerError ?? '' },
          viewerError === null ? t('readonly') : `${t('exportFailed')}: ${viewerError.slice(0, 60)}`,
        ),
      ),
    )
  }

  function iconOf(size) {
    return h(
      'svg',
      {
        viewBox: '0 0 24 24',
        width: size ?? 16,
        height: size ?? 16,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
        'aria-hidden': true,
      },
      h('rect', { x: 2.5, y: 4.5, width: 7, height: 5, rx: 1.4 }),
      h('rect', { x: 14.5, y: 14.5, width: 7, height: 5, rx: 1.4 }),
      h('path', { d: 'M9.5 7h2.8a2 2 0 0 1 2 2v5.6' }),
      h('path', { d: 'M13.4 12.9l1 1.6 1.6-1' }),
    )
  }

  /** Poll the workspace's scene pointer and open the tab when a refresh lands. */
  /**
   * DSH's `uiConversation.binding(session).activate(id)` only knows registered
   * *target builders* (chat, trajectory, tool history); a slot view id such as
   * `excalidraw` is not one of them, and the call silently does nothing. The
   * visible tab is driven by the Chat target's own store, which a plugin cannot
   * write, so on a stock DSH the Excalidraw view opens by clicking its tab. With
   * better-sidebar `openTab` does auto-open. Returns true only when such a
   * target genuinely exists, so a future DSH can light this path up again.
   */
  function activateNativeView(ctx, sessionId) {
    if (typeof sessionId !== 'string' || sessionId === '') return false
    try {
      const conversation = typeof ctx.get === 'function' ? ctx.get('uiConversation') : undefined
      const known = conversation?.views?.get?.(TAB_TYPE)
      if (known === undefined) return false
      const binding = conversation.binding?.(sessionId)
      if (typeof binding?.activate !== 'function') return false
      binding.activate(TAB_TYPE)
      return true
    } catch {
      return false
    }
  }

  /**
   * Poll the durable focus pointer. `mode: 'tab'` opens the better-sidebar tab;
   * `mode: 'native'` activates the conversation view (stock DSH). Exactly one
   * watcher is installed per profile, so a refresh never opens two surfaces.
   */
  function watchFocus(ctx, service, t, options = {}) {
    if (typeof document === 'undefined' || typeof window === 'undefined') return () => {}
    let handled = Symbol('none')
    let timer = null
    let stopped = false
    const api = createApi(ctx)
    const tick = async () => {
      if (stopped) return
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
      try {
        const response = await api.focus()
        const focus = response.payload?.focus
        if (focus === undefined || focus === null || focus.sessionId === undefined) return

        if (handled === focus.at) return
        let opened = false
        try {
          if (service !== undefined && typeof service.openTab === 'function') {
            service.openTab({ type: TAB_TYPE, title: t('title') }, { sessionId: focus.sessionId })
            opened = true
          } else if (options.mode === 'native') {
            // Stock DSH: activate the registered conversation view instead.
            opened = activateNativeView(ctx, focus.sessionId)
          }
        } catch {
          opened = false
        }
        // Consume the pointer only when a surface opened: a transient failure
        // must not swallow the one auto-open this refresh produced.
        if (opened) handled = focus.at
      } catch {
        /* the watcher must never throw into the host */
      }
    }
    let visibilityListener = null
    const kick = () => {
      tick()
      if (timer === null) timer = setInterval(tick, FOCUS_POLL)
    }
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
      visibilityListener = () => {
        if (document.visibilityState === 'visible') {
          document.removeEventListener('visibilitychange', visibilityListener)
          visibilityListener = null
          kick()
        }
      }
      document.addEventListener('visibilitychange', visibilityListener)
    } else {
      kick()
    }
    return () => {
      stopped = true
      if (timer !== null) clearInterval(timer)
      timer = null
      if (visibilityListener !== null) document.removeEventListener('visibilitychange', visibilityListener)
    }
  }

  return {
    inject: [],
    /** Test seam: pure helpers, exercised from Node with a stubbed loader. */
    __test: {
      parseScene,
      formatClock,
      createApi,
      createTranslate,
      pickSceneSlug,
      followTarget,
      renderSafely,
      withStyle,
      withMetadata,
      injectIntoRoot,
      rootTagEnd,
      base64Of,
      embeddedFontCss,
      exportFonts,
      fontCharacters,
      fetchExtraFonts,
      activateNativeView,
      nativeViewRequestAction,
      settleViewRequest,
      wheelZoomFactor,
      wheelIntent,
      zoomAt,
      panBy,
      screenToScene,
      sceneToScreen,
      marqueeRect,
      fitScaleFor,
      geometryScreenBox,
      selectionBounds,
      fontNotice,
      exportArtifacts,
      injectFontFaces,
      fontFaceRule,
      pngInput,
      matchesUnicodeRange,
      parseUnicodeRange,
      DICT,
      LITERAL_FALLBACK,
      TAB_TYPE,
      LOCALE_NS,
    },
    apply(ctx) {
      nativeCtx = ctx
      const disposeStyles = ensureStyles()
      ctx.effect(() => disposeStyles, 'dsh-excalidraw: styles')
      if (pluginTranslate === null) pluginTranslate = createTranslate(ctx)
      const disposeFonts = injectFontFaces(ctx)
      ctx.effect(() => disposeFonts, 'dsh-excalidraw: font faces')

      // ── native DSH slot (no better-sidebar needed) ─────────────────────
      // `slots` is DSH's own UI registry (the reference plugin uses the same
      // service for its conversation tabs). Read it with ctx.get: a profile that
      // does not serve it must still get the better-sidebar tab below.
      const registerNativeView = () => {
        const slots = typeof ctx.get === 'function' ? ctx.get('slots') : undefined
        if (slots === undefined || typeof slots.inject !== 'function' || typeof slots.register !== 'function')
          return null
        return (
          slots.inject('conversation.view', () =>
            slots.register(
              {
                name: 'conversation.view',
                id: 'excalidraw',
                order: 42,
                // The UI calls this later, outside apply: resolve it through the
                // module-level translate seat, never a callback-local binding.
                label: () => (pluginTranslate !== null ? pluginTranslate('title') : 'Excalidraw'),
                inject: (sessionId) => ({ sessionId }),
              },
              NativeDesignView,
            ),
          ) ?? null
        )
      }
      let nativeDispose = null
      let disposed = false
      ctx.effect(
        () => () => {
          disposed = true
        },
        'dsh-excalidraw: native view lifetime',
      )
      try {
        nativeDispose = registerNativeView()
      } catch (error) {
        ctx.logger?.warn?.(`dsh-excalidraw: native conversation view not registered: ${error?.message ?? error}`)
      }
      // The slots service may arrive after this plugin in a lazy profile: retry
      // once shortly after, in a browser only, without holding the page open.
      if (nativeDispose === null && typeof navigator !== 'undefined') {
        const timer = setTimeout(() => {
          if (disposed) return
          try {
            nativeDispose = registerNativeView()
            if (typeof nativeDispose === 'function' && !disposed) {
              ctx.effect(() => nativeDispose, 'dsh-excalidraw: native conversation view (late)')
              nativeDispose = null
            }
          } catch {
            /* the better-sidebar path already covers the feature */
          }
        }, 1500)
        ctx.effect(() => () => clearTimeout(timer), 'dsh-excalidraw: native view retry')
      }
      if (typeof nativeDispose === 'function') {
        ctx.effect(() => nativeDispose, 'dsh-excalidraw: native conversation view')
      }

      // The watcher runs in every profile: with better-sidebar it opens the tab,
      // without it it activates the conversation view (round 16 — it used to be
      // registered only inside the better-sidebar callback and thus never ran).
      const sidebarService = typeof ctx.get === 'function' ? ctx.get('betterSidebar') : undefined
      if (sidebarService === undefined) {
        // No better-sidebar: the conversation view is the only surface, so its
        // watcher is installed here (it used to be unreachable in this profile).
        ctx.effect(
          () => watchFocus(ctx, undefined, pluginTranslate ?? createTranslate(ctx), { mode: 'native' }),
          'dsh-excalidraw: focus watcher (native)',
        )
      }

      ctx.inject(['betterSidebar'], (bctx) => {
        const service = bctx.betterSidebar
        if (service === undefined) {
          bctx.logger?.warn?.(
            'dsh-excalidraw: dsh-better-sidebar is not mounted, so the Excalidraw tab cannot register',
          )
          return
        }
        const t = pluginTranslate ?? createTranslate(bctx)

        bctx.effect(
          () =>
            service.registerTab({
              id: TAB_TYPE,
              title: () => t('title'),
              description: () => t('description'),
              icon: iconOf,
              order: 42,
              single: true,
              component: (props) => h(DesignTab, { ...props, key: props.scope?.sessionId ?? 'none' }),
            }),
          'dsh-excalidraw: Excalidraw tab',
        )

        bctx.effect(
          () =>
            service.registerFileViewer({
              id: 'excalidraw:file',
              title: () => t('title'),
              description: () => t('readonly'),
              icon: iconOf,
              exts: ['excalidraw'],
              priority: 10,
              fetchStrategy: 'fsRead',
              detect: (path, head) => {
                if (/\.excalidraw\.json$/i.test(path)) return true
                if (head === undefined || head === null) return false
                const text = typeof head === 'string' ? head : new TextDecoder().decode(head)
                return /"type"\s*:\s*"excalidraw"/.test(text)
              },
              component: (props) =>
                h(FileScene, { ctx: props.ctx, content: props.content, path: props.path, title: props.title }),
            }),
          'dsh-excalidraw: file viewer',
        )

        bctx.effect(
          () =>
            service.registerFileIcon({
              id: 'excalidraw:icon',
              exts: ['excalidraw'],
              icon: () => iconOf(14),
            }),
          'dsh-excalidraw: file icon',
        )

        bctx.effect(() => watchFocus(bctx, service, t, { mode: 'tab' }), 'dsh-excalidraw: focus watcher')
      })
    },
  }
}
