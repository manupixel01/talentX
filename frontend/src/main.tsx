import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { Toaster } from 'react-hot-toast'
import App from './App'
import { queryClient } from './lib/queryClient'
import { ThemeProvider } from './theme/ThemeProvider'
import { MotionConfig } from 'framer-motion'
import './theme-tokens.css'
import './index.css'
import './fusion.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ThemeProvider>
    <MotionConfig reducedMotion="user">
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
        <Toaster position="top-right" containerStyle={{ top: 64 }} toastOptions={{ duration: 3000, className: 'tx-toast' }} />
      </BrowserRouter>
    </QueryClientProvider>
    </MotionConfig>
    </ThemeProvider>
  </React.StrictMode>
)
