import type { FloppyState } from '@shared/types'
import app from './App.module.css'
import styles from './FloppyPanel.module.css'
import { platform } from './platform'
import ui from './ui.module.css'

const KIND: Record<string, string> = { BVE: 'BVE-9100', CMX: 'CMX 3600', Setup: 'Setup' }

const size = (bytes: number): string => (bytes < 10_000 ? `${bytes} B` : `${Math.round(bytes / 1024)} KB`)
const date = (ms: number): string => {
  const d = new Date(ms)
  return `${d.toLocaleDateString(undefined, { year: '2-digit', month: '2-digit', day: '2-digit' })} ${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`
}

/** the end of a long path, which says which folder it is */
const shorter = (path: string, most = 52): string => (path.length > most ? `…${path.slice(-most + 1)}` : path)

function status(state: FloppyState): string {
  if (!state.folder) return 'No folder chosen'
  if (state.inDrive) return 'In drive B'
  if (state.inserted) return 'Goes in drive B when the editor has started'
  return 'Ejected: drive B is empty'
}

/** In the stage bar, right of Palette: opens the floppy panel. Its lamp is green while the folder is in drive B. */
export function FloppyButton({ state, open, onToggle }: { state: FloppyState | null; open: boolean; onToggle(): void }): JSX.Element {
  const lamp = state?.error ? app.lampWarn : state?.inDrive ? app.lampOn : app.lamp
  return (
    <button className={`${ui.btnSmall} ${app.decklink}`} aria-pressed={open} aria-expanded={open} title={state ? `Floppy: ${status(state)}${state.folder ? ` (${state.folder})` : ''}` : 'Floppy'} onClick={onToggle}>
      <i className={lamp} />Floppy
    </button>
  )
}

/**
 * A folder of the computer as the floppy in the editor's drive B. The editor's LOAD EDL reads its EDL files, its own and
 * CMX 3600 ones, and what SAVE EDL writes to the floppy lands in the folder.
 */
export default function FloppyPanel({ state, onClose, onError }: { state: FloppyState; onClose(): void; onError(action: Promise<void>): void }): JSX.Element {
  const floppy = platform.floppy!
  const shown = state.files
  return (
    <section className={styles.panel} aria-label="Floppy">
      <header className={styles.head}>
        <h2>Floppy <span className={app.dialogMeta}>drive B</span></h2>
        <button className={styles.close} aria-label="Close" title="Close" onClick={onClose}>×</button>
      </header>
      <div className={styles.folder}>
        <span className={styles.path} title={state.folder ?? undefined}>{state.folder ? shorter(state.folder) : 'Choose a folder of EDL files. It becomes the floppy in the editor\'s drive B.'}</span>
        <button className={ui.btnSmall} onClick={() => onError(floppy.pick())}>{state.folder ? 'Change…' : 'Choose folder…'}</button>
      </div>
      <div className={styles.status} role="status">
        <i className={state.inDrive ? app.lampOn : app.lamp} />
        <span>{status(state)}</span>
        <span className={ui.spacer} />
        {state.folder && <span className={styles.free}>{size(state.free)} free</span>}
      </div>
      {state.stale && <p className={styles.warn}>The folder has changed. <b>Refresh</b> puts the changes on the floppy.</p>}
      {state.error && <p className={styles.warn}>{state.error}</p>}
      {state.folder && (
        <div className={styles.list}>
          <table>
            <thead>
              <tr><th>Name</th><th>Format</th><th className={styles.num}>Size</th><th>Date</th></tr>
            </thead>
            <tbody>
              {shown.map((f) => (
                <tr key={f.name} className={f.deleted ? styles.deleted : undefined} title={f.name === f.dos ? f.name : `${f.name} is ${f.dos} on the floppy`}>
                  <td className={ui.mono}>{f.dos}{f.change && <span className={styles.change}>{f.change}</span>}{f.name.toUpperCase() !== f.dos && <span className={styles.long}>{f.name}</span>}</td>
                  <td>{f.deleted ? `Deleted (${f.deleted})` : KIND[f.kind] ?? ''}</td>
                  <td className={`${styles.num} ${ui.mono}`}>{size(f.size)}</td>
                  <td className={ui.mono}>{date(f.modified)}</td>
                </tr>
              ))}
              {!shown.length && <tr><td colSpan={4} className={styles.none}>No files for the editor in this folder: it reads .edl files.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {state.left.length > 0 && (
        <p className={styles.warn} title={state.left.map((l) => `${l.name}: ${l.why}`).join('\n')}>
          Not on the floppy: {state.left.map((l) => l.name).join(', ')}. {state.left[0].why}
        </p>
      )}
      {state.note && <p className={styles.note}>{state.note}</p>}
      <p className={styles.hint}>In the editor: <b>LOAD EDL</b> (SHIFT+1) or <b>SAVE EDL</b> (SHIFT+2), then F1 (MFD) and F2 (B). Saved files appear here.</p>
      <footer className={styles.foot}>
        <button className={ui.btnSmall} disabled={!state.folder} onClick={() => floppy.reveal()}>Open folder</button>
        <span className={ui.spacer} />
        {state.inserted ? (
          <button className={ui.btnSmall} onClick={() => onError(floppy.eject())}>Eject</button>
        ) : null}
        <button className={ui.btnSmall} disabled={!state.folder} title="Puts the folder in drive B again, with what changed on the computer" onClick={() => onError(floppy.insert())}>
          {state.inserted ? 'Refresh' : 'Insert'}
        </button>
      </footer>
    </section>
  )
}
