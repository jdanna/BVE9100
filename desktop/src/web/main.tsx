import './install'
import { hasMachine, wipeMachine } from './store'
import '../../../web/web.css'

// The web version's page: the landing page (web/landing.html, which vite.web.config.ts puts in index.html) until
// "Launch in browser", then the desktop app's interface, which starts the emulator. The interface is loaded only then,
// so that the landing page comes up at once, and its sound starts after the click, as browsers want.

const $ = (id: string): HTMLElement => document.getElementById(id)!
const landing = $('landing')
const startButton = $('startbtn') as HTMLButtonElement
const status = $('landstatus')
const startOver = $('landreset')

void hasMachine().then((saved) => (startOver.hidden = !saved))

startOver.onclick = async () => {
  await wipeMachine().catch(() => undefined)
  startOver.hidden = true
  status.textContent = 'This browser starts from the default setup next time.'
}

startButton.onclick = async () => {
  startButton.disabled = true
  startButton.textContent = 'Starting…'
  startOver.hidden = true
  try {
    const [{ StrictMode, createElement }, { createRoot }, { default: App }] = await Promise.all([import('react'), import('react-dom/client'), import('@renderer/App')])
    await import('./app')
    createRoot($('root')).render(createElement(StrictMode, null, createElement(App)))
    landing.hidden = true
    document.title = 'BVE-9100'
    ;(document.activeElement as HTMLElement | null)?.blur() // the hidden button would otherwise keep the keyboard (Firefox)
  } catch (err) {
    status.textContent = `The page could not load: ${(err as Error).message}`
    startButton.disabled = false
    startButton.textContent = 'Launch in browser'
  }
}
