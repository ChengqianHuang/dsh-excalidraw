import { fontStackOf } from '../renderer/primitives.mjs'
import {
  resolveLanguage,
  dictFor,
  pickLocaleId,
  readLanguageChoice,
  BACKGROUND_PRESETS,
  presetById,
  backgroundFor,
  readBackgroundChoice,
  writeBackgroundChoice,
  isDarkTheme,
} from './preferences.mjs'
import { createToolbar } from './toolbar.mjs'
import { createUseEditorScene } from './use-editor-scene.mjs'

// Only the explicit menu action measures live browser fonts. Loading a
// workspace file must never schedule an edit in the background.
function labelMeasure() {
  const context = globalThis.document?.createElement('canvas').getContext?.('2d')
  if (!context) return undefined
  return (line, size, family) => {
    context.font = size + 'px ' + fontStackOf(family)
    return context.measureText(line).width
  }
}

/** App state keys worth restoring; everything else is rebuilt by the editor. */
const APP_STATE_KEYS = [
  'viewBackgroundColor',
  'gridSize',
  'gridStep',
  'gridModeEnabled',
  'currentItemStrokeColor',
  'currentItemBackgroundColor',
  'currentItemFillStyle',
  'currentItemStrokeWidth',
  'currentItemStrokeStyle',
  'currentItemRoughness',
  'currentItemOpacity',
  'currentItemFontFamily',
  'currentItemFontSize',
  'currentItemTextAlign',
  'currentItemStrokeSharpness',
  'currentItemArrowType',
  'scrollX',
  'scrollY',
  'zoom',
]

function initialAppState(appState) {
  const picked = {}
  if (appState !== null && typeof appState === 'object') {
    for (const key of APP_STATE_KEYS) {
      if (appState[key] !== undefined) picked[key] = appState[key]
    }
  }
  return picked
}

/** Read the slug an `openTab` call carried in its navigation params, if any. */
function slugOfTab(tab) {
  try {
    const navigation =
      typeof tab?.navigation?.getSnapshot === 'function' ? tab.navigation.getSnapshot() : tab?.navigation
    const value = navigation?.params?.slug
    return typeof value === 'string' && value !== '' ? value : undefined
  } catch {
    return undefined
  }
}

function styleElement(css) {
  if (typeof document === 'undefined' || typeof css !== 'string' || css === '') return () => {}
  const previous = document.querySelector('style[data-plugin="dsh-excalidraw"][data-plugin-css="editor"]')
  if (previous !== null && previous.textContent === css) return () => {}
  const element = document.createElement('style')
  element.dataset.plugin = 'dsh-excalidraw'
  element.dataset.pluginCss = 'editor'
  element.textContent = css
  document.head.appendChild(element)
  return () => {
    element.remove()
  }
}

export function createSessionEditor(React, options, transport) {
  const { getJson, sendReport } = transport
  const useToolbar = createToolbar(React, transport)
  const useEditorScene = createUseEditorScene(React, transport)
  const css = typeof options.css === 'string' ? options.css : ''
  const load =
    typeof options.load === 'function'
      ? options.load
      : () => {
          throw new Error('no editor loader')
        }
  const h = React.createElement
  const { useEffect, useMemo, useState } = React

  /**
   * Keeps an editor crash inside this tab: a slot entry that throws blanks the
   * whole pane, which reads as "the tab does not open".
   */
  class EditorBoundary extends React.Component {
    constructor(props) {
      super(props)
      this.state = { error: null }
    }

    static getDerivedStateFromError(error) {
      return { error }
    }

    componentDidCatch(error) {
      try {
        console.error('[dsh-excalidraw] the Excalidraw editor crashed while rendering', error)
      } catch {
        /* logging must not throw */
      }
      try {
        this.props.onError?.(error)
      } catch {
        /* reporting must not throw */
      }
    }

    render() {
      if (this.state.error !== null) {
        const detail = this.state.error instanceof Error ? this.state.error.message : String(this.state.error)
        return h('div', { className: 'dsh-exc-hint' }, `${this.props.label}: ${detail}`)
      }
      return this.props.children
    }
  }
  // Never reuse an editor API or a pending save across conversations.
  function SessionEditor(props) {
    return h(EditorBody, { ...props, key: props.sessionId })
  }

  function EditorBody(props) {
    useEffect(() => styleElement(css), [])
    const sessionId = props.sessionId
    const report = (stage, detail) => sendReport(stage, detail, sessionId)
    useEffect(() => {
      report('mounted', { library: loaded.api !== null, theme: dark ? 'dark' : 'light' })
    }, [])
    const theme = typeof props.useTheme === 'function' ? props.useTheme((value) => value) : undefined
    const dark = isDarkTheme(theme)
    // The injected locale hook publishes whatever shape the locale service uses;
    // `document.documentElement.lang` covers a host that does not inject it.
    const localeSnapshot = typeof props.useLocale === 'function' ? props.useLocale((value) => value) : undefined
    const [language, setLanguage] = useState(readLanguageChoice)
    const [background, setBackground] = useState(readBackgroundChoice)
    const [readable, setReadable] = useState(false)
    const [promptPending, setPromptPending] = useState(true)
    const [promptError, setPromptError] = useState(false)
    useEffect(() => {
      if (!sessionId) return
      let live = true
      getJson('/prompt', { session: sessionId })
        .then((value) => {
          if (live) setReadable(value?.enabled === true)
        })
        .catch(() => {
          if (live) setPromptError(true)
        })
        .finally(() => {
          if (live) setPromptPending(false)
        })
      return () => {
        live = false
      }
    }, [sessionId])
    async function toggleReadable() {
      if (!sessionId || promptPending) return
      setPromptPending(true)
      setPromptError(false)
      try {
        const result = await transport.postJson('/prompt', { session: sessionId, enabled: !readable })
        if (result?.enabled !== !readable) throw new Error('Prompt setting was not applied')
        setReadable(result.enabled)
      } catch {
        setPromptError(true)
      } finally {
        setPromptPending(false)
      }
    }
    const dshLocale =
      pickLocaleId(localeSnapshot) ?? (typeof document !== 'undefined' ? document.documentElement?.lang : undefined)
    const editorLanguage = resolveLanguage(language, dshLocale)
    const t = (key) => {
      if (language !== 'auto' || typeof props.t !== 'function') {
        const dict = dictFor(editorLanguage)
        const local = dict[key]
        if (typeof local === 'string') return local
      }
      return typeof props.t === 'function' ? props.t(key) : key
    }
    const tab = typeof props.useTabInfo === 'function' ? props.useTabInfo().tab : undefined
    const initialSlug = useMemo(() => slugOfTab(tab) ?? 'architecture', [])
    const loaded = useMemo(() => {
      try {
        return { api: load(), error: null }
      } catch (error) {
        // Never blank the slot: report the reason in the panel and in the
        // console, because this is the one failure a user cannot work around.
        try {
          console.error('[dsh-excalidraw] the Excalidraw bundle failed to initialise', error)
        } catch {
          /* logging must not throw */
        }
        return { api: null, error }
      }
    }, [])
    const library = loaded.api

    const scene = useEditorScene({ initialSlug, sessionId, library, t })
    const { apiRef, body, problem, conflict, busy, onChange, onReload } = scene
    const bar = useToolbar(scene, { sessionId, t, language, setLanguage, readable, toggleReadable, promptPending })
    const backgroundOptions = BACKGROUND_PRESETS.filter((preset) => typeof preset.color === 'string')

    // The colour is applied to the live canvas and remembered per device; the
    // scene keeps it too, because the editor autosaves `viewBackgroundColor`
    // with the document. `auto` gives the theme behaviour back.
    const chooseBackground = (next) => {
      const choice = presetById(next).id
      const colour = backgroundFor(choice, dark, body?.appState?.viewBackgroundColor)
      setBackground(choice)
      writeBackgroundChoice(choice)
      const api = apiRef.current
      if (api !== null && typeof api.updateScene === 'function') {
        try {
          api.updateScene({ appState: { viewBackgroundColor: colour } })
        } catch {
          /* not mounted yet: initialData already carries the colour */
        }
      }
    }

    const banner = conflict
      ? h(
          'div',
          { className: 'dsh-exc-banner' },
          h('span', null, t('reload.banner')),
          h(
            'button',
            { type: 'button', className: 'dsh-exc-button', disabled: busy, onClick: onReload },
            t('reload.action'),
          ),
        )
      : null

    let canvas
    if (library === null) {
      const detail = loaded.error instanceof Error ? loaded.error.message : String(loaded.error ?? '')
      canvas = h('div', { className: 'dsh-exc-hint' }, `${t('editor.unavailable')}${detail === '' ? '' : ` ${detail}`}`)
    } else if (body === null) {
      canvas = h(
        'div',
        { className: 'dsh-exc-hint' },
        problem && !busy
          ? h('button', { type: 'button', className: 'dsh-exc-button', onClick: onReload }, t('retry'))
          : t('loading'),
      )
    } else {
      // Excalidraw swaps its main menu for host children (the menu tunnel). We
      // render the standard items and replace the fixed canvas-background
      // swatches with our presets: the built-in five are light colours that the
      // dark theme's `--theme-filter` inverts into five dark squares, and none
      // of them is a dark background.
      const menu =
        typeof library.MainMenu === 'function'
          ? h(
              library.MainMenu,
              null,
              h(library.MainMenu.DefaultItems.Export),
              h(library.MainMenu.DefaultItems.SaveAsImage),
              h(library.MainMenu.DefaultItems.SearchMenu),
              h(
                library.MainMenu.Item,
                { disabled: busy || conflict, onSelect: () => scene.tidyDiagram(labelMeasure()) },
                t('tidy'),
              ),
              h(library.MainMenu.DefaultItems.Help),
              h(library.MainMenu.DefaultItems.ClearCanvas),
              h(library.MainMenu.Separator),
              h(library.MainMenu.Group, { title: 'Excalidraw links' }, h(library.MainMenu.DefaultItems.Socials)),
              h(library.MainMenu.Separator),
              h(
                'div',
                { className: 'dsh-exc-bgmenu' },
                h('div', { className: 'dsh-exc-bgmenu-label' }, t('bg.label')),
                h(
                  'div',
                  { className: 'dsh-exc-swatches', role: 'group', 'aria-label': t('bg.label') },
                  h('button', {
                    type: 'button',
                    key: 'auto',
                    className: `dsh-exc-swatch dsh-exc-swatch-auto${background === 'auto' ? ' is-active' : ''}`,
                    title: t('bg.auto'),
                    'aria-label': t('bg.auto'),
                    'data-testid': 'dsh-exc-swatch-auto',
                    onClick: () => chooseBackground('auto'),
                  }),
                  backgroundOptions.map((preset) =>
                    h('button', {
                      type: 'button',
                      key: preset.id,
                      className: `dsh-exc-swatch${background === preset.id ? ' is-active' : ''}`,
                      title: `${t(preset.key)} · ${preset.color}`,
                      'aria-label': t(preset.key),
                      'data-testid': `dsh-exc-swatch-${preset.id}`,
                      style: { backgroundColor: preset.color },
                      onClick: () => chooseBackground(preset.id),
                    }),
                  ),
                ),
              ),
            )
          : null
      canvas = h(
        'div',
        { className: 'dsh-exc-canvas', inert: busy },
        h(
          EditorBoundary,
          {
            label: t('editor.unavailable'),
            onError: (error) => report('render-error', String(error?.message ?? error)),
          },
          h(
            library.Excalidraw,
            {
              key: scene.mount,
              initialData: {
                elements: body.elements,
                appState: {
                  ...initialAppState(body.appState),
                  // The chosen preset wins; `auto` keeps the scene's own colour or
                  // the theme default, so opening a saved scene looks as it was.
                  viewBackgroundColor: backgroundFor(background, dark, body.appState?.viewBackgroundColor),
                },
                files: body.files,
                scrollToContent: true,
              },
              theme: dark ? 'dark' : 'light',
              // Excalidraw re-reads this prop on update (componentDidUpdate →
              // updateLanguage), so switching the toolbar choice re-labels the
              // canvas in place without remounting the scene.
              langCode: editorLanguage,
              excalidrawAPI: (api) => {
                apiRef.current = api
              },
              onChange,
              UIOptions: {
                canvasActions: {
                  loadScene: false,
                  saveToActiveFile: false,
                  export: { saveFileToDisk: true },
                  saveAsImage: true,
                  clearCanvas: true,
                  // The default picker is replaced by ours in the menu tunnel.
                  changeViewBackgroundColor: false,
                },
              },
            },
            menu,
          ),
        ),
      )
    }

    return h(
      'div',
      {
        className: 'dsh-exc-root',
        // Tells the browser to draw native widgets (notably the open <select>
        // popup and its scrollbar) in the app's colour scheme.
        'data-app-theme': dark ? 'dark' : 'light',
      },
      bar,
      promptError ? h('div', { className: 'dsh-exc-problem', role: 'alert' }, t('readable.failed')) : null,
      problem === '' ? null : h('div', { className: 'dsh-exc-problem', role: 'alert' }, problem),
      banner,
      canvas,
    )
  }
  return SessionEditor
}
