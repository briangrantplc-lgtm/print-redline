import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import './index.css'
import App from './App.tsx'
import UpdateBar from './components/UpdateBar.tsx'
import { watchForUpdates } from './lib/update.ts'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

watchForUpdates()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <UpdateBar />
  </StrictMode>,
)
