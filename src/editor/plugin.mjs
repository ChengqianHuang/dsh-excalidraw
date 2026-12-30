import {
  EDITOR_LANGUAGES,
  LANGUAGE_STORAGE_KEY,
  resolveLanguage,
  dictFor,
  BACKGROUND_STORAGE_KEY,
  BACKGROUND_PRESETS,
  presetById,
  backgroundFor,
  DICT,
} from './preferences.mjs'
import { createSessionEditor } from './surface.mjs'
import { createEditorApi } from './api.mjs'

/** Tab type identity: unique across every sidebar-right registration. */
export const EDITOR_TAB_ID = 'dsh-excalidraw/editor'
/** The user-visible tab kind (what `ctx.sidebarRight.openTab` names). */
export const EDITOR_KIND = 'excalidraw'
/** Locale namespace for the editor copy. */
export const EDITOR_NS = 'dshExcalidrawEditor'
/** Where the host serves the editor's own fonts. */
export const EDITOR_ASSET_BASE = '/excalidraw/editor-assets/'
/**
 * Build the editor plugin object.
 *
 * @param {object} React - DSH's React, from the browser module table.
 * @param {{css?: string, base?: string, load?: () => {Excalidraw: Function, serializeAsJSON: Function}}} [options]
 * @returns {{apply: Function}}
 */
export function createEditorPlugin(React, options = {}) {
  const h = React.createElement
  return {
    /** Test seam: pure language and background helpers, exercised from Node. */
    __test: {
      EDITOR_LANGUAGES,
      LANGUAGE_STORAGE_KEY,
      BACKGROUND_PRESETS,
      BACKGROUND_STORAGE_KEY,
      backgroundFor,
      presetById,
      resolveLanguage,
      dictFor,
    },
    apply(ctx) {
      const transport = createEditorApi(options.base, ctx)
      const { sendReport } = transport
      const SessionEditor = createSessionEditor(React, options, transport)
      // The editor resolves its relative font URLs against this base.
      try {
        window.EXCALIDRAW_ASSET_PATH = EDITOR_ASSET_BASE
      } catch {
        /* no window: nothing to configure */
      }
      // The exported plugin names these services in `inject`, so they are ready
      // here; reading them through `get` keeps this half inert (rather than
      // throwing) in a host that mounts the plugin without declaring them.
      const read = (name) => ctx.get(name)
      const slots = read('slots')
      const locale = read('locale')
      const tabTypes = read('sidebarRightTabs')
      const status = {
        slots: typeof slots?.register === 'function' && typeof slots?.inject === 'function',
        locale: typeof locale?.register === 'function' && typeof locale?.bind === 'function',
        tabTypes: typeof tabTypes?.register === 'function',
      }
      sendReport('apply', status)
      if (!status.slots || !status.locale || !status.tabTypes) {
        sendReport('register-skip', status)
        return
      }
      const fail = (step, error) => {
        sendReport('register-error', `${step}: ${error?.stack ?? error}`)
        try {
          console.error(`[dsh-excalidraw] ${step} registration failed`, error)
        } catch {
          /* logging must not throw */
        }
      }
      const dicts = {}
      for (const [code, entries] of Object.entries(DICT)) dicts[code] = entries
      try {
        ctx.effect(() => locale.register(EDITOR_NS, dicts), 'dsh-excalidraw: editor dictionaries')
        status.localeRegistered = true
      } catch (error) {
        fail('locale', error)
      }
      const t = locale.bind(EDITOR_NS)
      const themeService = read('theme')
      const themeFace = {
        getSnapshot: () => {
          try {
            return themeService?.getTheme?.()
          } catch {
            return undefined
          }
        },
        subscribe: (listener) => {
          try {
            return ctx.on?.('theme/change', listener) ?? (() => {})
          } catch {
            return () => {}
          }
        },
      }
      // The editor language choice ("自动") follows DSH's own UI language.
      const localeFace = {
        getSnapshot: () => {
          try {
            return locale.getSnapshot?.()
          } catch {
            return undefined
          }
        },
        subscribe: (listener) => {
          try {
            return locale.subscribe?.(listener) ?? (() => {})
          } catch {
            return () => {}
          }
        },
      }
      // Body and title first, so the tab type never points at a missing cell.
      try {
        ctx.effect(
          () =>
            slots.inject('sidebar.right.pane.tab', () =>
              slots.register(
                {
                  name: 'sidebar.right.pane.tab',
                  key: EDITOR_TAB_ID,
                  locale: EDITOR_NS,
                  inject: (sessionId) => ({ sessionId, hooks: { theme: themeFace, locale: localeFace } }),
                },
                SessionEditor,
              ),
            ),
          'dsh-excalidraw: editor tab body',
        )
        status.body = true
      } catch (error) {
        fail('tab body', error)
      }
      try {
        ctx.effect(
          () =>
            slots.inject('sidebar.right.pane.tab.title', () =>
              slots.register(
                {
                  name: 'sidebar.right.pane.tab.title',
                  key: EDITOR_TAB_ID,
                  locale: EDITOR_NS,
                },
                (props) => {
                  const info = typeof props.useTabInfo === 'function' ? props.useTabInfo() : undefined
                  const label = info?.tab?.title ?? t('tab.title')
                  return h('span', { className: 'dsh-exc-title' }, label)
                },
              ),
            ),
          'dsh-excalidraw: editor tab title',
        )
        status.title = true
      } catch (error) {
        fail('tab title', error)
      }
      try {
        ctx.effect(
          () =>
            tabTypes.register({
              id: EDITOR_TAB_ID,
              kind: EDITOR_KIND,
              keepMounted: true,
              title: () => t('tab.title'),
              guide: [
                {
                  id: 'board',
                  order: 30,
                  title: () => t('tab.title'),
                  description: () => t('tab.guide'),
                },
              ],
            }),
          'dsh-excalidraw: editor tab type',
        )
        status.type = true
      } catch (error) {
        fail('tab type', error)
      }
      sendReport('registered', status)
    },
  }
}

export {
  EDITOR_LANGUAGES,
  LANGUAGE_STORAGE_KEY,
  resolveLanguage,
  dictFor,
  BACKGROUND_STORAGE_KEY,
  BACKGROUND_PRESETS,
  presetById,
  backgroundFor,
}
