import {useEffect, useState} from 'react'
import {Hammer, LogOut, Maximize, Minimize, MousePointer2, Settings2, Footprints} from 'lucide-react'
import {ASSETS, assetOf} from '../assets'
import {floorName} from '../geometry'
import {lockPointer, unlockPointer, usePlay} from '../scene/Walkthrough'
import {useDesign} from '../store'

/** Minimal game HUD for first-person play: location, mode toggle, hotbar, hints, save state and the pause menu. */
export function PlayHud({schoolName, onExit, fullscreen, toggleFullscreen}: {schoolName: string; onExit: () => void; fullscreen: boolean; toggleFullscreen: () => void}) {
  const p = usePlay()
  const saveState = useDesign(s => s.saveState)
  const [hints, setHints] = useState(true)
  // control hints fade out while exploring, and come back when the mode changes
  useEffect(() => { setHints(true); if (p.paused) return; const t = window.setTimeout(() => setHints(false), 6000); return () => window.clearTimeout(t) }, [p.mode, p.paused])
  useEffect(() => { if (!p.message) return; const t = window.setTimeout(() => usePlay.getState().set({message: ''}), 3500); return () => window.clearTimeout(t) }, [p.message])
  const build = p.mode === 'build'
  const saveText = saveState === 'saving' ? 'Saving…' : saveState === 'error' ? 'Save failed' : saveState === 'local' ? 'Saved on device' : 'Saved'
  return <div className={'sd-play' + (p.paused ? ' is-paused' : '')}>
    {!p.paused && <div className="sd-crosshair" aria-hidden="true"/>}
    <div className="sd-play-tl"><strong>{schoolName || 'School'}</strong><span>{floorName(p.level)} · {p.where}</span></div>
    <div className="sd-play-tr" role="group" aria-label="Play mode">
      <button type="button" className={!build ? 'is-active' : ''} onClick={() => p.set({mode: 'explore'})}><Footprints size={13}/> Explore</button>
      <button type="button" className={build ? 'is-active' : ''} onClick={() => p.set({mode: 'build'})}><Hammer size={13}/> Build</button>
    </div>
    {(p.target || p.message) && !p.paused && <div className={'sd-play-msg' + (build && !p.valid ? ' is-bad' : '')}>{p.message || (build ? p.target + ' · left-click removes' : p.target)}</div>}
    {build && !p.paused && <div className="sd-hotbar" role="toolbar" aria-label="Hotbar">
      {p.hotbar.map((k, i) => <button key={i} type="button" className={i === p.slot ? 'is-active' : ''} onClick={() => p.set({slot: i})} title={assetOf(k).label}>
        <em>{i === 9 ? 0 : i + 1}</em><span>{assetOf(k).label}</span></button>)}
      <small>{p.rot}° · {Math.round(p.scale * 100)}%{p.valid ? '' : ' · blocked'}</small>
    </div>}
    {(hints || build) && !p.paused && <div className="sd-play-bl">
      <span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> move · <kbd>Mouse</kbd> look · <kbd>Space</kbd> jump · <kbd>Shift</kbd> run · <kbd>Tab</kbd> {build ? 'explore' : 'build'} · <kbd>Esc</kbd> menu</span>
      {build ? <span><kbd>Right</kbd> place · <kbd>Left</kbd> remove · <kbd>Ctrl</kbd>+<kbd>Right</kbd> replace · <kbd>1–0</kbd> <kbd>Wheel</kbd> item · <kbd>R</kbd> rotate · <kbd>[</kbd><kbd>]</kbd> size · <kbd>Alt</kbd> edits aimed object · <kbd>Ctrl+Z</kbd> undo</span>
        : <span><kbd>Wheel</kbd> walking speed ({p.speed.toFixed(1)}×) · <kbd>Left-click</kbd> shows what you are looking at</span>}
    </div>}
    <div className="sd-play-br"><span className={'sd-play-save is-' + saveState}>{saveText}</span>
      <button type="button" onClick={() => unlockPointer()} title="Menu (Esc)" aria-label="Menu"><Settings2 size={14}/></button></div>
    {p.paused && <div className="sd-play-menu" role="dialog" aria-label="Paused">
      <div className="sd-play-card">
        <h2>{schoolName || 'School'} · first person</h2>
        <p>{floorName(p.level)} · {p.where}</p>
        <button type="button" id="sd-play-resume" className="is-primary" onClick={() => lockPointer()}><MousePointer2 size={15}/> {p.where ? 'Resume' : 'Click to play'}</button>
        <div className="sd-play-modes">
          <button type="button" className={!build ? 'is-active' : ''} onClick={() => p.set({mode: 'explore'})}><Footprints size={14}/> Explore: walk the finished school</button>
          <button type="button" className={build ? 'is-active' : ''} onClick={() => p.set({mode: 'build'})}><Hammer size={14}/> Build: place and remove things</button>
        </div>
        <label>Mouse sensitivity <input type="range" min={0.3} max={2.5} step={0.1} value={p.sensitivity} onChange={e => p.set({sensitivity: Number(e.target.value)})}/> <b>{p.sensitivity.toFixed(1)}</b></label>
        <label>Walking speed <input type="range" min={0.4} max={3} step={0.1} value={p.speed} onChange={e => p.set({speed: Number(e.target.value)})}/> <b>{p.speed.toFixed(1)}×</b></label>
        {build && <div className="sd-play-slots">
          <h3>Hotbar</h3>
          {p.hotbar.map((k, i) => <label key={i}><em>{i === 9 ? 0 : i + 1}</em>
            <select value={k} onChange={e => { const hb = [...p.hotbar]; hb[i] = e.target.value; p.set({hotbar: hb}) }}>
              {ASSETS.filter(a => a.special !== 'room' || a.key === k || a.key.startsWith('room_')).map(a => <option key={a.key} value={a.key}>{a.category} · {a.label}</option>)}
            </select></label>)}
        </div>}
        <div className="sd-play-actions">
          <button type="button" onClick={toggleFullscreen}>{fullscreen ? <><Minimize size={14}/> Exit full screen</> : <><Maximize size={14}/> Full screen</>}</button>
          <button type="button" onClick={onExit}><LogOut size={14}/> Back to editor</button>
        </div>
        <p className="sd-play-note">Everything you build is saved to the same school design as the editor. Rooms, floors, benches and exam seating stay linked.</p>
      </div>
    </div>}
  </div>
}
