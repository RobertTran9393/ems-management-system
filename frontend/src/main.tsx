import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { installAuthFetchInterceptor } from './config/api.ts'
import App from './App.tsx'
import { BrandingProvider } from './context/BrandingContext.tsx'

installAuthFetchInterceptor();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrandingProvider>
      <App />
    </BrandingProvider>
  </StrictMode>,
)
