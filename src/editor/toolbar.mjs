import { createHistoryPanel } from './history.mjs'
import { EDITOR_LANGUAGES, writeLanguageChoice } from './preferences.mjs'

export function createToolbar(React, { getJson, postJson }) {
  const HistoryPanel = createHistoryPanel(React, getJson)
  const h = React.createElement
  const { useState } = React
  /** A 14px trash glyph for the scene toolbar. */
  function trashIcon() {
    return h(
      'svg',
      {
        viewBox: '0 0 16 16',
        width: 14,
        height: 14,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.4,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
      },
      h('path', { d: 'M2.5 4.5h11' }),
      h('path', { d: 'M6 4.5V3.2h4v1.3' }),
      h('path', { d: 'M3.8 4.5l.7 8.1h7l.7-8.1' }),
      h('path', { d: 'M6.5 7v3.6M9.5 7v3.6' }),
    )
  }

  /** A 10px chevron for the compact selects. */
  function chevronIcon() {
    return h(
      'svg',
      {
        viewBox: '0 0 10 10',
        width: 10,
        height: 10,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.3,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
      },
      h('path', { d: 'M2.2 3.8 5 6.6l2.8-2.8' }),
    )
  }

  /** A 14px plus glyph for the new-scene action. */
  function plusIcon() {
    return h(
      'svg',
      {
        viewBox: '0 0 16 16',
        width: 14,
        height: 14,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
      },
      h('path', { d: 'M8 3v10M3 8h10' }),
    )
  }

  return function useToolbar(scene, { sessionId, t, language, setLanguage, readable, setReadable }) {
    const { body, slug, scenes, status, busy, switchTo, createScene: create, removeScene: remove } = scene
    const [creating, setCreating] = useState(false)
    const [confirmingDelete, setConfirmingDelete] = useState(false)
    const [draft, setDraft] = useState('')
    const [historyOpen, setHistoryOpen] = useState(false)
    if (historyOpen && body) return h(HistoryPanel, { scene, sessionId, t, close: () => setHistoryOpen(false) })
    async function createScene() {
      if (await create(draft)) {
        setCreating(false)
        setDraft('')
      }
    }

    function removeScene() {
      setConfirmingDelete(false)
      return remove()
    }

    const options = scenes.map((entry) => h('option', { key: entry.slug, value: entry.slug }, entry.name ?? entry.slug))
    if (!scenes.some((entry) => entry.slug === slug)) options.push(h('option', { key: slug, value: slug }, slug))

    const statusText =
      status === 'saving' ? t('saving') : status === 'dirty' ? t('dirty') : status === 'failed' ? t('failed') : ''

    const languageOptions = EDITOR_LANGUAGES.map((entry) =>
      h(
        'option',
        {
          key: entry.id,
          value: entry.id,
          title: typeof entry.label === 'string' ? entry.label : t(entry.key),
        },
        typeof entry.short === 'string' ? entry.short : t(entry.shortKey),
      ),
    )

    // A compact select dressed as a DSH header control: no native chrome, a
    // chevron from our own sheet, 28px tall, radius from the theme.
    const field = (className, title, value, onChange, options) =>
      h(
        'span',
        { className: `dsh-exc-field ${className}`, title },
        h(
          'select',
          {
            className: 'dsh-exc-select',
            disabled: className === 'dsh-exc-scene' && (busy || !body),
            value,
            'aria-label': title,
            onChange,
          },
          options,
        ),
        h('span', { className: 'dsh-exc-chevron', 'aria-hidden': 'true' }, chevronIcon()),
      )

    // Flip the host's prompt section. The host applies it immediately and
    // persists it in the background; a failed write reverts the switch.
    const toggleReadable = () => {
      const next = readable !== true
      setReadable(next)
      postJson('/prompt', { enabled: next }).catch(() => setReadable(!next))
    }

    return confirmingDelete
      ? h(
          'div',
          { className: 'dsh-exc-bar dsh-exc-confirm', role: 'alertdialog', 'aria-label': t('delete.ask') },
          h('span', { className: 'dsh-exc-confirm-text' }, `${t('delete.ask')} “${slug}”`),
          h('button', { type: 'button', className: 'dsh-exc-text dsh-exc-danger', onClick: removeScene }, t('delete')),
          h(
            'button',
            { type: 'button', className: 'dsh-exc-text dsh-exc-quiet', onClick: () => setConfirmingDelete(false) },
            t('cancel'),
          ),
        )
      : h(
          'div',
          { className: 'dsh-exc-bar' },
          // New scene first: it is the most reached-for action in the tab.
          creating
            ? null
            : h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-exc-icon',
                  disabled: busy || !body,
                  onClick: () => setCreating(true),
                  title: t('new'),
                  'aria-label': t('new'),
                },
                plusIcon(),
              ),
          creating
            ? h(
                'span',
                { className: 'dsh-exc-create' },
                h('input', {
                  className: 'dsh-exc-input',
                  value: draft,
                  placeholder: t('new.name'),
                  'aria-label': t('new.name'),
                  autoFocus: true,
                  onChange: (event) => setDraft(event.target.value),
                  onKeyDown: (event) => {
                    if (event.key === 'Enter') createScene()
                    if (event.key === 'Escape') {
                      setCreating(false)
                      setDraft('')
                    }
                  },
                }),
                h(
                  'button',
                  { type: 'button', className: 'dsh-exc-text', disabled: busy, onClick: createScene },
                  t('create'),
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-exc-text dsh-exc-quiet',
                    onClick: () => {
                      setCreating(false)
                      setDraft('')
                    },
                  },
                  t('cancel'),
                ),
              )
            : field(
                'dsh-exc-scene',
                t('scene.label'),
                slug,
                (event) => {
                  switchTo(event.target.value)
                },
                options,
              ),
          h('span', { className: 'dsh-exc-spacer' }),
          statusText === ''
            ? null
            : h(
                'span',
                {
                  className: `dsh-exc-status dsh-exc-status-${status}`,
                  role: 'status',
                  'aria-live': 'polite',
                },
                statusText,
              ),
          !creating &&
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-exc-text dsh-exc-quiet',
                disabled: busy || !body || scene.conflict,
                onClick: () => setHistoryOpen(true),
              },
              t('history'),
            ),
          // "DSH readable" : whether the agent's system prompt is told about this
          // canvas. Sits in the top-right cluster, next to the language chooser.
          h(
            'label',
            { className: 'dsh-exc-switch', title: t('readable.hint') },
            h('input', {
              type: 'checkbox',
              className: 'dsh-exc-switch-input',
              checked: readable,
              onChange: toggleReadable,
              role: 'switch',
              'aria-label': t('readable.label'),
              'aria-checked': readable === true ? 'true' : 'false',
              'data-testid': 'dsh-exc-readable',
            }),
            h('span', { className: 'dsh-exc-switch-track', 'aria-hidden': 'true' }),
            h('span', { className: 'dsh-exc-switch-text' }, t('readable.label')),
          ),
          field(
            'dsh-exc-lang',
            t('lang.label'),
            language,
            (event) => {
              const next = event.target.value
              setLanguage(next)
              writeLanguageChoice(next)
            },
            languageOptions,
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-exc-icon dsh-exc-icon-danger',
              disabled: busy || !body,
              onClick: () => setConfirmingDelete(true),
              title: t('delete'),
              'aria-label': t('delete'),
            },
            trashIcon(),
          ),
        )
  }
}
