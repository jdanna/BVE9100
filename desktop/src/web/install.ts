import { platform } from './platform'

// The interface finds its platform at window.bve (src/renderer/src/platform.ts), as the desktop's preload script puts it
// there. This module goes first, before anything of the interface is loaded.
window.bve = platform
