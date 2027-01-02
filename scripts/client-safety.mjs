// The published Excalidraw SDK inlines the hosted app's Vite environment.
// Remove only its unused Firebase JSON field from the minified editor.
// A change in upstream syntax must fail the final check, not widen this match.
export function omitHostedFirebase(editor) {
  return editor.replace(/,VITE_APP_FIREBASE_CONFIG:'\{[^'\\\r\n]*\}'(?=,)/g, '')
}

export function checkClientSafety(source) {
  // Report only the category. A minified source line can contain the entire key.
  for (const [category, pattern] of [
    ['Firebase configuration', /VITE_APP_FIREBASE_CONFIG|\.firebase(?:app\.com|io\.com)/],
    ['Google API key', /AIza[\w-]{35}/],
    ['GitHub token', /(?:gh[pousr]_|github_pat_)[\w-]{30,}/],
    ['npm token', /npm_[a-zA-Z0-9]{36,}/],
    ['private key', /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/],
  ]) {
    if (pattern.test(source)) throw new Error('Refusing to write client.js: possible ' + category)
  }
}
