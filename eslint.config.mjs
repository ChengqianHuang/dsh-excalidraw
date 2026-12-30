import globals from 'globals'

export default [
  { ignores: ['client.js', 'src/fonts-data.mjs', 'node_modules/**'] },
  {
    files: ['src/**/*.mjs', 'lib/**/*.js', 'index.js', 'scripts/**/*.mjs'],
    languageOptions: { globals: globals.node },
    rules: {
      'no-undef': 'error',
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
      'no-unreachable': 'error',
      'no-dupe-keys': 'error',
      'no-const-assign': 'error',
    },
  },
  { files: ['src/**/*.mjs'], languageOptions: { globals: globals.browser } },
]
