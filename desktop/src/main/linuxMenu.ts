import { app } from 'electron'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'

/** An AppImage is not installed, so the desktop knows neither its name nor its icon. This adds it to the user's applications
 *  menu, which gives the window and the dock the right icon too, and keeps the entry up to date when the file moves. */
export function addToMenu(icon: string): void {
  const image = process.env['APPIMAGE']
  if (process.platform !== 'linux' || !image) return
  try {
    const data = process.env['XDG_DATA_HOME'] || join(homedir(), '.local/share')
    const icons = join(data, 'icons/hicolor/512x512/apps'), entries = join(data, 'applications')
    const iconTo = join(icons, 'bve-9100.png'), entryTo = join(entries, 'bve-9100.desktop')
    // Exec has quoting rules of its own, under those of the file
    const quoted = `"${image.replace(/["`$\\]/g, '\\$&').replace(/\\/g, '\\\\').replace(/%/g, '%%')}"`
    const entry = ['[Desktop Entry]', 'Type=Application', 'Name=BVE-9100', 'Comment=Sony BVE-9100 video editor', `Exec=${quoted}`, `TryExec=${image.replace(/\\/g, '\\\\')}`,
      'Icon=bve-9100', 'StartupWMClass=bve-9100', 'Categories=AudioVideo;Video;', `X-AppImage-Version=${app.getVersion()}`, ''].join('\n')
    if (!existsSync(iconTo) || !readFileSync(iconTo).equals(readFileSync(icon))) {
      mkdirSync(icons, { recursive: true })
      copyFileSync(icon, iconTo)
    }
    if (!existsSync(entryTo) || readFileSync(entryTo, 'utf8') !== entry) {
      mkdirSync(entries, { recursive: true })
      writeFileSync(entryTo, entry)
    }
  } catch (err) {
    console.error('Not added to the applications menu:', err)
  }
}
