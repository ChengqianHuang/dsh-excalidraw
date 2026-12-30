import { compareElements } from '../core/changes.mjs'

// Mounted only while the DSH toolbar is showing history. Fetch the selected
// document on demand, never the whole archive. A slow response cannot replace
// the user's later selection.
export function createHistoryPanel(React, getJson) {
  const { createElement: h, useState, useEffect } = React
  return function HistoryPanel({ sessionId, scene, t, close }) {
    const [items, setItems] = useState(null)
    const [id, select] = useState('')
    const [preview, setPreview] = useState(null)
    const [error, setError] = useState('')
    useEffect(() => {
      let live = true
      getJson('/history', { session: sessionId })
        .then(({ items }) => {
          if (live) setItems(items)
        })
        .catch((e) => {
          if (live) setError(e.message)
        })
      return () => {
        live = false
      }
    }, [sessionId])

    // For another existing scene, open it in the editor first. Only its own
    // loaded base version is valid. Missing targets use create-only restore.
    const available = items?.filter(
      (row) => row.slug === scene.slug || !scene.scenes.some((item) => item.slug === row.slug),
    )
    const selected = available?.find((row) => row.id === id) ?? available?.[0]
    useEffect(() => {
      if (!selected) return
      let live = true
      setError('')
      getJson('/history', { session: sessionId, slug: selected.slug, id: selected.id })
        .then(({ scene: document }) => {
          if (live) setPreview({ id: selected.id, document })
        })
        .catch((e) => {
          if (live) setError(e.message)
        })
      return () => {
        live = false
      }
    }, [selected, sessionId])

    const ready = selected && preview?.id === selected.id && !error
    const current =
      selected?.slug === scene.slug ? (scene.apiRef.current?.getSceneElements() ?? scene.body.elements) : []
    const changes = ready && compareElements(current, preview.document.elements)
    const summary = changes ? '+' + changes.added + '  ~' + changes.modified + '  −' + changes.removed : ''
    const label = error || (!items ? t('loading') : !selected ? t('history.empty') : !ready ? t('loading') : summary)
    return h(
      'div',
      { className: 'dsh-exc-bar', role: 'group', 'aria-label': t('history') },
      selected &&
        h(
          'select',
          {
            className: 'dsh-exc-select',
            style: { minWidth: 0, flex: 1 },
            'aria-label': t('history'),
            value: selected.id,
            disabled: scene.busy,
            onChange: (e) => select(e.target.value),
          },
          available.map((row) =>
            h('option', { key: row.id, value: row.id }, row.slug + ' · ' + new Date(row.at).toLocaleString()),
          ),
        ),
      h(
        'span',
        {
          role: 'status',
          title: t('history.changes'),
          style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
        },
        label,
      ),
      selected &&
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-exc-text',
            disabled: !ready || scene.busy || scene.conflict,
            onClick: async () => {
              if (await scene.restoreScene(selected)) close()
            },
          },
          t('history.restore'),
        ),
      h(
        'button',
        { type: 'button', className: 'dsh-exc-text dsh-exc-quiet', disabled: scene.busy, onClick: close },
        t('cancel'),
      ),
    )
  }
}
