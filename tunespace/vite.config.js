import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// __BUILD_TIME__: when this version was built (shown in Settings, so you can tell which version a device runs).
// In the built app, the design file (CSS) loads in parallel instead of holding up the first picture, so the opening
// animation (styled inside index.html) appears sooner. The app's own screens stay hidden until the design file has
// arrived, so nothing is ever shown unstyled (after 2.5 s they show anyway, as a safety net).
const fasterFirstPicture = {
  name: 'tunespace-faster-first-picture',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler(html) {
      return html
        .replace(/<link rel="stylesheet" crossorigin href="(\/assets\/[^"]+\.css)">/g, (_, href) =>
          `<link rel="preload" as="style" crossorigin href="${href}" onload="this.ownerDocument.documentElement.classList.add('css-ready');this.onload=null;this.rel='stylesheet'">` +
          `<noscript><link rel="stylesheet" crossorigin href="${href}"></noscript>`)
        .replace('</head>', `<style>html:not(.css-ready) #root{visibility:hidden}</style>` +
          `<script>setTimeout(function(){document.documentElement.classList.add('css-ready')},2500)</script></head>`)
    },
  },
}

export default defineConfig({
  plugins: [react(), tailwindcss(), fasterFirstPicture],
  define: { __BUILD_TIME__: JSON.stringify(new Date().toISOString()) },
})
