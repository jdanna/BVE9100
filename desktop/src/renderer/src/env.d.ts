/// <reference types="vite/client" />
import type { Platform } from '@shared/types'

declare global {
  interface Window {
    bve: Platform
  }
}
