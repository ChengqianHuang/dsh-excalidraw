import {
  USER_MIN_SCALE,
  USER_MAX_SCALE,
  ZOOM_STEP,
  PAN_STEP,
  DRAG_THRESHOLD,
  HIT_SLOP,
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
} from './viewport.mjs'
import { elementGeometries, elementsInRect, hitTestGeometry } from '../renderer.mjs'

export function createSceneCanvas(React) {
  const h = React.createElement
  const { useState, useEffect, useMemo, useRef, useCallback } = React
  /**
   * Render one scene on a pan/zoom surface.
   *
   * This is a *viewer*: drag pans, ctrl/meta + wheel (or a pinch) zooms at the
   * cursor, shift-drag marquees, click selects, double-click fits. Nothing here
   * mutates the scene — selection never leaves the plugin.
   */
  return function SceneCanvas({ rendered, scene, t, error, status = 'ready', onDoubleClick }) {
    const hostRef = useRef(null)
    const [view, setView] = useState({ scale: 1, x: 0, y: 0 })
    const [, setHostSize] = useState({ w: 0, h: 0 })
    const [dragging, setDragging] = useState(false)
    const [selection, setSelection] = useState([])
    const [marquee, setMarquee] = useState(null)
    const dragRef = useRef(null)
    const pointersRef = useRef(new Map())
    const pinchRef = useRef(null)
    const sizeRef = useRef({ w: 0, h: 0, fitScale: 1 })
    const viewRef = useRef(view)
    const fitRef = useRef(null)
    const renderedRef = useRef(rendered)
    const failed = (error !== undefined && error !== null) || status === 'error'
    viewRef.current = view
    renderedRef.current = rendered

    const geometries = useMemo(() => {
      if (scene === null || scene === undefined) return []
      try {
        return elementGeometries(scene.elements)
      } catch {
        return []
      }
    }, [scene])
    const geometriesRef = useRef(geometries)
    geometriesRef.current = geometries
    const selectionRef = useRef(selection)
    selectionRef.current = selection

    // A new scene invalidates the old selection indexes.
    const sceneKey = rendered === null ? 'none' : `${rendered.width}:${rendered.height}:${rendered.svg.length}`
    useEffect(() => {
      setSelection([])
      setMarquee(null)
    }, [sceneKey])

    const fit = useCallback(() => {
      const host = hostRef.current
      if (host === null) return
      const box = host.getBoundingClientRect()
      if (box.width < 8 || box.height < 8) return
      const scale = fitScaleFor(renderedRef.current, box.width, box.height)
      sizeRef.current = { w: box.width, h: box.height, fitScale: scale }
      setHostSize({ w: box.width, h: box.height })
      setView({ scale, x: 0, y: 0 })
    }, [])

    useEffect(() => {
      fit()
    }, [fit, rendered])

    fitRef.current = fit
    const mounted = rendered !== null

    // The surface is resizable (sidebar drag, window resize): re-fit only while
    // the reader has not shaped the view by hand.
    useEffect(() => {
      const host = hostRef.current
      if (host === null || typeof ResizeObserver === 'undefined') return undefined
      let pending = null
      const observer = new ResizeObserver(() => {
        if (pending !== null) clearTimeout(pending)
        pending = setTimeout(() => {
          pending = null
          const box = host.getBoundingClientRect()
          sizeRef.current = { w: box.width, h: box.height, fitScale: sizeRef.current.fitScale }
          setHostSize({ w: box.width, h: box.height })
          const rest = viewRef.current
          const fitted = rest.x === 0 && rest.y === 0 && Math.abs(rest.scale - sizeRef.current.fitScale) < 1e-6
          if (fitted) fitRef.current?.()
        }, 60)
      })
      observer.observe(host)
      return () => {
        if (pending !== null) clearTimeout(pending)
        observer.disconnect()
      }
    }, [mounted])

    // Wheel / trackpad: pan is the default, ctrl/meta (pinch) zooms at the cursor.
    useEffect(() => {
      const host = hostRef.current
      if (host === null) return undefined
      const onWheel = (event) => {
        if (renderedRef.current === null) return
        event.preventDefault()
        const rect = host.getBoundingClientRect()
        const point = {
          x: event.clientX - (rect.left + rect.width / 2),
          y: event.clientY - (rect.top + rect.height / 2),
        }
        const intent = wheelIntent(event)
        if (intent === 'zoom') {
          const factor = wheelZoomFactor(event.deltaY, event.deltaMode)
          setView((current) => zoomAt(current, point, factor))
          return
        }
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1
        const dx = intent === 'pan-x' ? -(event.deltaY || event.deltaX) * unit : -(event.deltaX || 0) * unit
        const dy = intent === 'pan-x' ? 0 : -(event.deltaY || 0) * unit
        setView((current) => panBy(current, dx, dy))
      }
      host.addEventListener('wheel', onWheel, { passive: false })
      return () => host.removeEventListener('wheel', onWheel)
    }, [mounted])

    /** Host-relative point of a pointer/mouse event. */
    const pointOf = useCallback((event) => {
      const host = hostRef.current
      if (host === null) return { x: 0, y: 0 }
      const rect = host.getBoundingClientRect()
      return { x: event.clientX - (rect.left + rect.width / 2), y: event.clientY - (rect.top + rect.height / 2) }
    }, [])

    const selectAt = useCallback((scenePoint, additive) => {
      const hit = hitTestGeometry(geometriesRef.current, scenePoint, HIT_SLOP)
      const ids = selectionRef.current
      if (hit === null) {
        if (!additive) setSelection([])
        return
      }
      const key = hit.id
      if (!additive) {
        setSelection([key])
        return
      }
      setSelection(ids.includes(key) ? ids.filter((id) => id !== key) : [...ids, key])
    }, [])

    const onPointerDown = useCallback(
      (event) => {
        if (renderedRef.current === null) return
        // Buttons inside the canvas (zoom controls) keep their own behaviour.
        if (event.target !== event.currentTarget && event.target?.dataset?.noPan === 'true') return
        pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
        if (pointersRef.current.size === 2) {
          const [a, b] = [...pointersRef.current.values()]
          pinchRef.current = {
            distance: Math.hypot(a.x - b.x, a.y - b.y) || 1,
            mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
            view,
          }
          dragRef.current = null
          setDragging(false)
          return
        }
        if (event.button !== 0 && event.button !== 1) return
        if (event.button === 1) event.preventDefault()
        // Keyboard shortcuts apply to the canvas the reader just touched.
        event.currentTarget.focus?.({ preventScroll: true })
        const marqueeMode = event.button === 0 && event.shiftKey === true
        dragRef.current = {
          mode: marqueeMode ? 'marquee' : 'pan',
          button: event.button,
          startClient: { x: event.clientX, y: event.clientY },
          startView: view,
          startPoint: pointOf(event),
          moved: false,
        }
        if (!marqueeMode) setDragging(true)
        event.currentTarget.setPointerCapture?.(event.pointerId)
      },
      [pointOf, view],
    )

    const onPointerMove = useCallback(
      (event) => {
        const pointers = pointersRef.current
        if (pointers.has(event.pointerId)) pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
        // Two fingers: pinch zoom + pan, anchored at the midpoint.
        const pinch = pinchRef.current
        if (pinch !== null && pointers.size === 2) {
          const [a, b] = [...pointers.values()]
          const distance = Math.hypot(a.x - b.x, a.y - b.y) || 1
          const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
          const host = hostRef.current
          if (host === null) return
          const rect = host.getBoundingClientRect()
          const anchor = { x: mid.x - (rect.left + rect.width / 2), y: mid.y - (rect.top + rect.height / 2) }
          const previous = {
            x: pinch.mid.x - (rect.left + rect.width / 2),
            y: pinch.mid.y - (rect.top + rect.height / 2),
          }
          const zoomed = zoomAt(pinch.view, previous, distance / pinch.distance)
          setView(panBy(zoomed, anchor.x - previous.x, anchor.y - previous.y))
          return
        }
        const drag = dragRef.current
        if (drag === null) return
        const dx = event.clientX - drag.startClient.x
        const dy = event.clientY - drag.startClient.y
        if (!drag.moved && Math.hypot(dx, dy) >= DRAG_THRESHOLD) drag.moved = true
        if (!drag.moved) return
        if (drag.mode === 'pan') {
          setView(panBy(drag.startView, dx, dy))
        } else {
          setMarquee({ a: drag.startPoint, b: pointOf(event) })
        }
      },
      [pointOf],
    )

    const endPointer = useCallback(
      (event) => {
        pointersRef.current.delete(event.pointerId)
        if (pointersRef.current.size < 2) pinchRef.current = null
        const drag = dragRef.current
        dragRef.current = null
        if (drag === null) return
        setDragging(false)
        if (!drag.moved && drag.button === 0) {
          selectAt(screenToScene(drag.startView, renderedRef.current, drag.startPoint), event.shiftKey === true)
          setMarquee(null)
          return
        }
        if (drag.mode === 'marquee' && drag.moved) {
          const current = screenToScene(viewRef.current, renderedRef.current, pointOf(event))
          const rect = marqueeRect(drag.startPoint, current)
          const picked = elementsInRect(geometriesRef.current, rect)
          setSelection((ids) => {
            const merged = new Set(event.shiftKey === true ? ids : [])
            for (const geometry of picked) merged.add(geometry.id)
            return [...merged]
          })
        }
        setMarquee(null)
      },
      [pointOf, selectAt],
    )

    const handleDoubleClick = useCallback(
      (event) => {
        const point = screenToScene(viewRef.current, renderedRef.current, pointOf(event))
        const hit = hitTestGeometry(geometriesRef.current, point, HIT_SLOP)
        if (hit === null) {
          fit()
          onDoubleClick?.()
          return
        }
        // Double-click an element: frame it (read-only "zoom to element").
        const host = hostRef.current
        if (host === null) return
        const rect = host.getBoundingClientRect()
        const geometry = geometriesRef.current.find((candidate) => candidate.id === hit.id)
        if (geometry === undefined) return
        const width = Math.max(Math.abs(geometry.box.width), 24)
        const height = Math.max(Math.abs(geometry.box.height), 24)
        const scale = Math.min(
          USER_MAX_SCALE,
          Math.max(USER_MIN_SCALE, Math.min(rect.width / width, rect.height / height) * 0.8),
        )
        const centre = sceneToScreen({ scale, x: 0, y: 0 }, renderedRef.current, {
          x: geometry.box.x + geometry.box.width / 2,
          y: geometry.box.y + geometry.box.height / 2,
        })
        setView({ scale, x: -centre.x, y: -centre.y })
        setSelection([hit.id])
      },
      [fit, onDoubleClick, pointOf],
    )

    /** Frame the current selection (Shift+2), like Excalidraw/Figma. */
    const zoomToSelection = useCallback(() => {
      const host = hostRef.current
      const bounds = selectionBounds(geometriesRef.current, selectionRef.current)
      if (host === null || bounds === null) return
      const rect = host.getBoundingClientRect()
      const width = Math.max(bounds.maxX - bounds.minX, 24)
      const height = Math.max(bounds.maxY - bounds.minY, 24)
      const scale = Math.min(
        USER_MAX_SCALE,
        Math.max(USER_MIN_SCALE, Math.min(rect.width / width, rect.height / height) * 0.8),
      )
      const centre = sceneToScreen({ scale, x: 0, y: 0 }, renderedRef.current, {
        x: (bounds.minX + bounds.maxX) / 2,
        y: (bounds.minY + bounds.maxY) / 2,
      })
      setView({ scale, x: -centre.x, y: -centre.y })
    }, [])

    const onKeyDown = useCallback(
      (event) => {
        const key = event.key
        const host = hostRef.current
        if (host === null) return
        const centre = { x: 0, y: 0 }
        if ((event.ctrlKey || event.metaKey) && (key === 'a' || key === 'A')) {
          event.preventDefault()
          setSelection(geometriesRef.current.map((geometry) => geometry.id))
          return
        }
        if (key === 'Escape') {
          setSelection([])
          setMarquee(null)
          return
        }
        if (key === '+' || key === '=') {
          event.preventDefault()
          setView((current) => zoomAt(current, centre, ZOOM_STEP))
          return
        }
        if (key === '-' || key === '_') {
          event.preventDefault()
          setView((current) => zoomAt(current, centre, 1 / ZOOM_STEP))
          return
        }
        if (key === '0') {
          event.preventDefault()
          setView((current) => zoomAt(current, centre, 1 / current.scale))
          return
        }
        if ((key === '1' && event.shiftKey) || key === 'Home') {
          event.preventDefault()
          fit()
          return
        }
        if (key === '2' && event.shiftKey) {
          event.preventDefault()
          zoomToSelection()
          return
        }
        const step =
          key === 'ArrowLeft'
            ? [-PAN_STEP, 0]
            : key === 'ArrowRight'
              ? [PAN_STEP, 0]
              : key === 'ArrowUp'
                ? [0, -PAN_STEP]
                : key === 'ArrowDown'
                  ? [0, PAN_STEP]
                  : null
        if (step !== null) {
          event.preventDefault()
          setView((current) => panBy(current, step[0], step[1]))
        }
      },
      [fit, zoomToSelection],
    )

    const zoomTo = useCallback((factor) => setView((current) => zoomAt(current, { x: 0, y: 0 }, factor)), [])
    const zoomTo100 = useCallback(() => setView((current) => zoomAt(current, { x: 0, y: 0 }, 1 / current.scale)), [])

    const selectionBoxes = useMemo(() => {
      if (selection.length === 0) return []
      const wanted = new Set(selection)
      const screenView = view
      return geometries
        .filter((geometry) => wanted.has(geometry.id))
        .map((geometry) => ({ id: geometry.id, box: geometryScreenBox(screenView, rendered, geometry) }))
    }, [geometries, rendered, selection, view])

    const marqueeBox =
      marquee === null
        ? null
        : (() => {
            const a = sceneToScreen(view, rendered, marquee.a)
            const b = sceneToScreen(view, rendered, marquee.b)
            return {
              left: Math.min(a.x, b.x),
              top: Math.min(a.y, b.y),
              width: Math.abs(a.x - b.x),
              height: Math.abs(a.y - b.y),
            }
          })()

    if (rendered === null) {
      const note = () => {
        if (error !== undefined && error !== null) return `${t('error')} — ${error}`
        if (status === 'loading') return t('loading')
        if (status === 'error') return t('error')
        return `${t('empty')} ${t('emptyHint')}`
      }
      return h(
        'div',
        { className: 'dsh-xcal-canvas' },
        h('div', { className: `dsh-xcal-note${failed ? ' dsh-xcal-note-error' : ''}` }, note()),
      )
    }
    if (rendered.svg === '') {
      return h(
        'div',
        { className: 'dsh-xcal-canvas' },
        h('div', { className: 'dsh-xcal-note dsh-xcal-note-error' }, rendered.error ?? t('empty')),
      )
    }

    const zoomLabel = `${Math.round(view.scale * 100)}%`
    return h(
      'div',
      {
        className: `dsh-xcal-canvas${dragging ? ' dragging' : ''}`,
        ref: hostRef,
        tabIndex: 0,
        role: 'application',
        'aria-label': t('canvasHint'),
        onPointerDown,
        onPointerMove,
        onPointerUp: endPointer,
        onPointerCancel: endPointer,
        onDoubleClick: handleDoubleClick,
        onKeyDown,
      },
      h(
        'div',
        { className: 'dsh-xcal-viewport' },
        h('div', {
          style: {
            width: rendered.width,
            height: rendered.height,
            marginLeft: -rendered.width / 2,
            marginTop: -rendered.height / 2,
            transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
          },
          dangerouslySetInnerHTML: { __html: rendered.svg },
        }),
      ),
      ...selectionBoxes.map((entry) =>
        h('div', {
          key: `sel-${entry.id}`,
          className: 'dsh-xcal-sel',
          style: {
            left: entry.box.left,
            top: entry.box.top,
            width: entry.box.width,
            height: entry.box.height,
            transform: entry.box.rotate === 0 ? undefined : `rotate(${entry.box.rotate}rad)`,
          },
        }),
      ),
      marqueeBox === null
        ? null
        : h('div', {
            className: 'dsh-xcal-marquee',
            style: { left: marqueeBox.left, top: marqueeBox.top, width: marqueeBox.width, height: marqueeBox.height },
          }),
      h(
        'div',
        { className: 'dsh-xcal-hint' },
        selection.length > 0 ? `${selection.length} ${t('selected')}` : t('canvasHint'),
      ),
      h(
        'div',
        { className: 'dsh-xcal-zoom' },
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-xcal-zbtn',
            title: t('zoomOut'),
            'aria-label': t('zoomOut'),
            'data-no-pan': 'true',
            onMouseDown: (e) => e.stopPropagation(),
            onPointerDown: (e) => e.stopPropagation(),
            onClick: () => zoomTo(1 / ZOOM_STEP),
          },
          '−',
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-xcal-zbtn',
            title: t('resetZoom'),
            'data-no-pan': 'true',
            onMouseDown: (e) => e.stopPropagation(),
            onPointerDown: (e) => e.stopPropagation(),
            onClick: zoomTo100,
          },
          zoomLabel,
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-xcal-zbtn',
            title: t('zoomIn'),
            'aria-label': t('zoomIn'),
            'data-no-pan': 'true',
            onMouseDown: (e) => e.stopPropagation(),
            onPointerDown: (e) => e.stopPropagation(),
            onClick: () => zoomTo(ZOOM_STEP),
          },
          '+',
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-xcal-zbtn',
            title: t('fitToScreen'),
            'aria-label': t('fitToScreen'),
            'data-no-pan': 'true',
            onMouseDown: (e) => e.stopPropagation(),
            onPointerDown: (e) => e.stopPropagation(),
            onClick: fit,
          },
          '⤢',
        ),
      ),
    )
  }
}
