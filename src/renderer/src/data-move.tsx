// The page of the small window that moves the data folders. It runs before Pelago itself: no store, no
// settings and no preload exist yet. Words and numbers come ready from the main process.
import './assets/main.css'
import './assets/pelago-theme.css'

import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  DATA_MOVE_SHOW,
  type DataMoveAct,
  type DataMoveView
} from '../../shared/app-lifecycle/data-move-view'
import { applyDocumentTheme } from './app-shell/appearance/document-theme'
import { DataMovePanel } from './components/data-move/DataMovePanel'
import { applyPelagoBuiltInPaletteToDocument } from './pelago-shell/pelago-built-in-palette'

function paint(): void {
  applyDocumentTheme('system')
  applyPelagoBuiltInPaletteToDocument('archipelago')
}
paint()
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', paint)

// The first view can arrive before the page has drawn itself.
let latest: DataMoveView | null = null
let draw: ((view: DataMoveView) => void) | null = null
Object.assign(window, {
  [DATA_MOVE_SHOW]: (view: DataMoveView): void => {
    latest = view
    document.documentElement.lang = view.lang
    draw?.(view)
  }
})

let clicks = 0
function answer(act: DataMoveAct): void {
  clicks += 1
  window.location.hash = `${act}-${clicks}`
}

function DataMovePage(): React.JSX.Element | null {
  const [view, setView] = useState(latest)
  useEffect(() => {
    draw = setView
    setView(latest)
    return () => {
      draw = null
    }
  }, [])
  return view ? <DataMovePanel view={view} onAct={answer} /> : null
}

const root = document.getElementById('root')
if (root) {
  createRoot(root).render(
    <StrictMode>
      <DataMovePage />
    </StrictMode>
  )
}
