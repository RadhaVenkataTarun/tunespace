import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// __BUILD_TIME__: when this version was built (shown in Settings, so you can tell which version a device runs).
export default defineConfig({ plugins: [react(), tailwindcss()], define: { __BUILD_TIME__: JSON.stringify(new Date().toISOString()) } })
