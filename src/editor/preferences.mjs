/**
 * The editor languages offered in the tab toolbar.
 *
 * `auto` follows DSH's own UI language; every other entry is an Excalidraw
 * language code. Excalidraw ships 55 locale files inside the bundle, so adding
 * a language is one line here (plus a `DICT` entry when the toolbar copy should
 * follow it).
 */
export const EDITOR_LANGUAGES = Object.freeze([
  { id: 'auto', key: 'lang.auto', shortKey: 'lang.auto.short' },
  { id: 'zh-CN', label: '简体中文', short: '中文' },
  { id: 'en', label: 'English', short: 'EN' },
])

/** localStorage key holding the user's choice (per device, not per workspace). */
export const LANGUAGE_STORAGE_KEY = 'dsh.excalidraw.editor-language'

/** Prefix families `auto` maps from a DSH locale id to an Excalidraw code. */
const LOCALE_FAMILIES = Object.freeze([
  ['zh-TW', ['zh-tw', 'zh-hk', 'zh-hant']],
  ['zh-CN', ['zh']],
  ['ja-JP', ['ja']],
  ['ko-KR', ['ko']],
  ['de-DE', ['de']],
  ['fr-FR', ['fr']],
  ['es-ES', ['es']],
  ['ru-RU', ['ru']],
  ['pt-BR', ['pt']],
  ['it-IT', ['it']],
  ['nl-NL', ['nl']],
  ['pl-PL', ['pl']],
  ['tr-TR', ['tr']],
  ['vi-VN', ['vi']],
  ['th-TH', ['th']],
])

/** The Excalidraw language code for a stored choice and the DSH locale id. */
export function resolveLanguage(choice, dshLocale) {
  const picked = typeof choice === 'string' ? choice.trim() : ''
  if (picked !== '' && picked !== 'auto') return picked
  const id = String(dshLocale ?? '').toLowerCase()
  for (const [code, prefixes] of LOCALE_FAMILIES) {
    if (prefixes.some((prefix) => id.startsWith(prefix))) return code
  }
  return 'en'
}

/** The toolbar dictionary for one Excalidraw language code. */
export function dictFor(language) {
  const id = String(language ?? '').toLowerCase()
  if (id.startsWith('zh')) return DICT.zh
  return DICT.en
}

/** The locale id out of whatever shape the locale service publishes. */
export function pickLocaleId(snapshot) {
  if (snapshot === null || typeof snapshot !== 'object') return undefined
  for (const key of ['id', 'locale', 'language', 'code']) {
    const value = snapshot[key]
    if (typeof value === 'string' && value !== '') return value
  }
  return undefined
}

export function readLanguageChoice() {
  try {
    const stored = localStorage.getItem(LANGUAGE_STORAGE_KEY)
    if (typeof stored === 'string' && stored !== '') return stored
  } catch {
    /* private mode or no storage */
  }
  return 'auto'
}

export function writeLanguageChoice(id) {
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, id)
  } catch {
    /* private mode or no storage */
  }
}

/** localStorage key holding the canvas background preset (per device). */
export const BACKGROUND_STORAGE_KEY = 'dsh.excalidraw.editor-background'

/**
 * The canvas backgrounds offered in the tab toolbar.
 *
 * A dark DSH theme makes every Excalidraw canvas dark, which is wrong for
 * diagrams meant to be read or exported on white. `auto` keeps the theme
 * behaviour; every other entry is an explicit colour, with a light half and a
 * dark half so both are one click away.
 */
export const BACKGROUND_PRESETS = Object.freeze([
  { id: 'auto', key: 'bg.auto' },
  { id: 'white', key: 'bg.white', color: '#ffffff' },
  { id: 'paper', key: 'bg.paper', color: '#f7f4ed' },
  { id: 'mist', key: 'bg.mist', color: '#eef2f7' },
  { id: 'sage', key: 'bg.sage', color: '#eef4ec' },
  { id: 'black', key: 'bg.black', color: '#000000' },
  { id: 'ink', key: 'bg.ink', color: '#111417' },
  { id: 'slate', key: 'bg.slate', color: '#1e2430' },
  { id: 'navy', key: 'bg.navy', color: '#0d1a2b' },
])

/** The preset for a stored id, falling back to `auto`. */
export function presetById(id) {
  const wanted = typeof id === 'string' ? id : ''
  return BACKGROUND_PRESETS.find((preset) => preset.id === wanted) ?? BACKGROUND_PRESETS[0]
}

/**
 * The canvas colour a preset choice means.
 *
 * An explicit preset wins; `auto` keeps the colour the scene already stores
 * (the editor saved it with the document) and otherwise follows the theme, with
 * the same two defaults Excalidraw uses on its own.
 */
export function backgroundFor(choice, dark, storedColor) {
  const preset = presetById(choice)
  if (preset.color !== undefined) return preset.color
  if (typeof storedColor === 'string' && storedColor.trim() !== '') return storedColor
  return dark === true ? '#121212' : '#ffffff'
}

export function readBackgroundChoice() {
  try {
    const stored = localStorage.getItem(BACKGROUND_STORAGE_KEY)
    if (typeof stored === 'string' && presetById(stored).id === stored) return stored
  } catch {
    /* private mode or no storage */
  }
  return 'auto'
}

export function writeBackgroundChoice(id) {
  try {
    localStorage.setItem(BACKGROUND_STORAGE_KEY, id)
  } catch {
    /* private mode or no storage */
  }
}

export const DICT = {
  en: {
    'tab.title': 'Excalidraw',
    'tab.guide': 'Draw or edit the diagram here',
    loading: 'Loading scene…',
    retry: 'Retry',
    empty: 'No scene yet.',
    new: 'New',
    'new.name': 'Scene name',
    create: 'Create',
    cancel: 'Cancel',
    delete: 'Delete',
    'delete.ask': 'Delete this scene? A local history copy will remain.',
    tidy: 'Fit labels and align bound arrows',
    'tidy.failed': 'Unable to adjust diagram',
    history: 'History',
    'history.empty': 'No earlier versions',
    'history.changes': 'Elements added / changed / removed. Restore replaces the whole scene.',
    'history.restore': 'Restore version',
    'history.failed': 'Could not restore version',
    'delete.failed': 'Could not delete the scene',
    saving: 'Saving…',
    saved: 'Saved',
    dirty: 'Unsaved changes',
    failed: 'Save failed',
    'reload.banner': 'This scene changed on disk. Reloading discards unsaved changes.',
    'reload.action': 'Load the new version',
    'load.failed': 'Could not load the scene',
    'save.failed': 'Could not save the scene',
    'scene.label': 'Scene',
    'editor.unavailable': 'The Excalidraw editor could not be loaded.',
    'lang.label': 'Editor language',
    'lang.auto': 'Automatic',
    'lang.auto.short': 'Auto',
    'bg.label': 'Canvas background',
    'bg.auto': 'Follow theme',
    'bg.white': 'White',
    'bg.paper': 'Paper',
    'bg.mist': 'Mist',
    'bg.sage': 'Sage',
    'bg.black': 'Black',
    'bg.ink': 'Ink',
    'bg.slate': 'Slate',
    'bg.navy': 'Navy',
    'readable.label': 'DSH readable',
    'readable.hint': 'Add a canvas hint for this conversation only. Tools remain available when off.',
    'readable.failed': 'Could not sync the canvas hint for this conversation.',
  },
  zh: {
    'tab.title': 'Excalidraw',
    'tab.guide': '在这里直接画图或修改图',
    loading: '正在载入场景…',
    retry: '重试',
    empty: '还没有场景。',
    new: '新建',
    'new.name': '场景名称',
    create: '创建',
    cancel: '取消',
    delete: '删除',
    'delete.ask': '删除场景？本地历史仍会保留。',
    tidy: '整理文字框与箭头',
    'tidy.failed': '整理图纸失败',
    history: '历史',
    'history.empty': '暂无历史版本',
    'history.changes': '新增 / 变更 / 删除的元素数。恢复会替换整张画布。',
    'history.restore': '恢复此版',
    'history.failed': '恢复版本失败',
    'delete.failed': '无法删除场景',
    saving: '保存中…',
    saved: '已保存',
    dirty: '有未保存的修改',
    failed: '保存失败',
    'reload.banner': '磁盘上的场景已更改。重新载入会丢弃未保存的修改。',
    'reload.action': '载入新版本',
    'load.failed': '无法载入场景',
    'save.failed': '无法保存场景',
    'scene.label': '场景',
    'editor.unavailable': 'Excalidraw 编辑器加载失败。',
    'lang.label': '编辑器语言',
    'lang.auto': '跟随 DSH',
    'lang.auto.short': '自动',
    'bg.label': '画布背景',
    'bg.auto': '跟随主题',
    'bg.white': '白色',
    'bg.paper': '纸张',
    'bg.mist': '雾蓝',
    'bg.sage': '浅绿',
    'bg.black': '纯黑',
    'bg.ink': '墨黑',
    'bg.slate': '石板',
    'bg.navy': '深海',
    'readable.label': 'DSH可读',
    'readable.hint': '仅为当前对话添加画布提示。关闭后绘图工具仍可调用。',
    'readable.failed': '当前对话的画布提示开关同步失败。',
  },
}
/** Best-effort light/dark detection from the theme snapshot, then the document. */
export function isDarkTheme(snapshot) {
  const named = String(snapshot?.theme ?? snapshot?.id ?? snapshot?.mode ?? snapshot?.resolved ?? '').toLowerCase()
  if (named.includes('dark')) return true
  if (named.includes('light')) return false
  if (typeof document === 'undefined') return false
  try {
    const scheme = String(globalThis.getComputedStyle?.(document.documentElement)?.colorScheme ?? '').toLowerCase()
    if (scheme.includes('dark')) return true
    if (scheme.includes('light')) return false
  } catch {
    /* fall through */
  }
  return false
}
