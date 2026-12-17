import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  build: {
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        // Big libraries get their own files: they download in parallel and stay cached between
        // releases (only the app code changes). Exports and charts load only when used.
        // Only the named packages themselves are grouped; small helpers they share with the app
        // (clsx and the like) stay with the app, so the home page doesn't download charts or exports.
        manualChunks(id) {
          // build helpers every page needs; left alone they can land inside the exports or charts file
          if (id.includes('vite/preload-helper') || id.includes('commonjsHelpers') || id.includes('vite/modulepreload-polyfill')) return 'helpers'
          const pkg = id.match(/node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)/)?.[1]?.replace('\\', '/')
          if (!pkg) return undefined
          // tiny helpers used both by the app and by the chart/export libraries
          if (['clsx', 'react-is', 'tslib', '@babel/runtime', 'use-sync-external-store'].includes(pkg)) return 'helpers'
          if (pkg === 'recharts' || pkg.startsWith('d3-') || pkg === 'victory-vendor') return 'charts'
          if (['exceljs', 'jspdf', 'jspdf-autotable', 'html2canvas', 'canvg', 'dompurify', 'core-js', 'fflate'].includes(pkg)) return 'exports'
          if (['react', 'react-dom', 'react-router', 'react-router-dom', 'scheduler'].includes(pkg)) return 'react'
          if (pkg.startsWith('@supabase/')) return 'supabase'
          return undefined
        },
      },
    },
  },
})
