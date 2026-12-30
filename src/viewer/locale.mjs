export const LOCALE_NS = 'excalidraw';
export const DICT = {
  en: {
    title: 'Excalidraw',
    description: 'Live Excalidraw scene of this workspace',
    refresh: 'Refresh',
    refreshTitle: 'Pull the newest scene from Excalidraw+',
    empty: 'No scene yet. Ask the agent to refresh from Excalidraw+ or import a local scene.',
    loading: 'Loading scene…',
    error: 'Could not load the scene',
    updated: 'Updated',
    elements: 'elements',
    noScene: 'No scene yet',
    readonly: 'Read-only',
    exportSvg: 'SVG',
    exportPng: 'PNG',
    exportSvgTitle: 'Download the scene as SVG',
    exportPngTitle: 'Download the scene as PNG (up to 2x, capped at 2048 px)',
    exportFailed: 'Export failed',
    follow: 'Follow',
    emptyHint: 'Ask the agent to refresh or import a scene first',
    canvasHint: 'Drag to pan · ⌘/Ctrl + wheel or pinch to zoom · Shift-drag to select',
    selected: 'selected',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    resetZoom: 'Reset zoom to 100%',
    fitToScreen: 'Fit to screen',
  },
  zh: {
    title: 'Excalidraw 图',
    description: '当前工作区的实时 Excalidraw 场景',
    refresh: '刷新',
    refreshTitle: '从 Excalidraw+ 拉取最新场景',
    empty: '还没有场景。让 agent 从 Excalidraw+ 刷新，或导入本地场景。',
    loading: '正在加载场景…',
    error: '场景加载失败',
    updated: '更新于',
    elements: '个元素',
    noScene: '暂无场景',
    readonly: '只读',
    exportSvg: 'SVG',
    exportPng: 'PNG',
    exportSvgTitle: '把当前场景下载为 SVG',
    exportPngTitle: '把当前场景下载为 PNG（最多 2 倍，长边上限 2048 px）',
    exportFailed: '导出失败',
    follow: '跟随最新',
    emptyHint: '先让 agent 刷新或导入一次场景',
    canvasHint: '拖动平移 · ⌘/Ctrl + 滚轮或双指缩放 · Shift + 拖动框选',
    selected: '已选中',
    zoomIn: '放大',
    zoomOut: '缩小',
    resetZoom: '重置为 100%',
    fitToScreen: '适应窗口',
  },
};

export const LITERAL_FALLBACK = DICT.en;

const translateCache = new WeakMap();
/** Translation seat: the locale service when present, plain literals otherwise. */
export function createTranslate(ctx) {
  if (ctx !== null && typeof ctx === 'object') {
    const cached = translateCache.get(ctx);
    if (cached !== undefined) return cached;
    const fresh = buildTranslate(ctx);
    translateCache.set(ctx, fresh);
    return fresh;
  }
  return buildTranslate(ctx);
}

function buildTranslate(ctx) {
  let bound = null;
  let active = LITERAL_FALLBACK;
  let unsubscribe = null;
  try {
    ctx.inject(['locale'], (lctx) => {
      const service = lctx.locale;
      if (service === undefined) return;
      try {
        service.register(LOCALE_NS, DICT);
      } catch (error) {
        // A duplicate namespace registration must not take the tab down.
        if (ctx.logger !== undefined) ctx.logger.warn?.(`dsh-excalidraw: locale register failed: ${String(error)}`);
      }
      const snapshot = service.getSnapshot?.();
      if (snapshot?.language !== undefined) active = DICT[snapshot.language] ?? LITERAL_FALLBACK;
      try {
        const stop = service.subscribe?.((snap) => {
          active = DICT[snap?.language] ?? LITERAL_FALLBACK;
        });
        if (typeof stop === 'function') unsubscribe = stop;
      } catch {
        /* subscribe is best-effort */
      }
      bound = service.bind?.(LOCALE_NS) ?? null;
    });
  } catch {
    /* no locale service: literals */
  }
  const translate = (key) => {
    if (typeof bound === 'function') {
      try {
        const text = bound(key);
        if (typeof text === 'string' && text !== key) return text;
      } catch {
        /* fall through to the literal */
      }
    }
    return active[key] ?? LITERAL_FALLBACK[key] ?? key;
  };
  // The locale service keeps the listener until it is released; the plugin's
  // own dispose must release it (one per context, so this is the only one).
  if (typeof unsubscribe === 'function') {
    const dispose = () => {
      try { unsubscribe(); } catch { /* already gone */ }
      translateCache.delete(ctx);
    };
    if (ctx?.effect !== undefined) ctx.effect(() => dispose, 'dsh-excalidraw: locale subscription');
  }
  return translate;
}
