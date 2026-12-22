// oxlint-disable react/only-export-components -- entry module: it renders, it is not a component module for fast refresh
import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'

// Two routes, no router library: the landing page at "/" and the studio at "/app".
// Both are lazy so the landing page never downloads the editor or any ML code.
const App = lazy(() => import('./App'))
const Landing = lazy(() => import('./features/landing/Landing'))
const isApp = location.pathname.replace(/\/+$/, '') === '/app'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense fallback={null}>{isApp ? <App /> : <Landing />}</Suspense>
  </StrictMode>,
)
