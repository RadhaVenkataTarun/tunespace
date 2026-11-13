// Settings for `npm test` (the player tests in src/*.test.jsx run in a simulated browser).
export default {
  oxc: { jsx: { runtime: 'automatic' } },
  esbuild: { jsx: 'automatic' },
  test: { environment: 'jsdom', testTimeout: 30000 },
}
