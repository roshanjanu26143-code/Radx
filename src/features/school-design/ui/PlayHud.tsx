import {useEffect, useState} from 'react'
import {Backpack, Feather, Save, Hammer, LogOut, Maximize, Minimize, MousePointer2, Settings2, Footprints} from 'lucide-react'
import {ASSETS, assetOf, isSeatingBench} from '../assets'
import {floorName, roomCode} from '../geometry'
import {benchCapacity} from '../examSync'
import {lockPointer, unlockPointer, usePlay} from '../scene/Walkthrough'
import {useDesign} from '../store'
import {Inventory, ItemIcon, inSimulation} from './Inventory'

/** Minimal game HUD for first-person play: location, mode toggle, hotbar, hints, save state and the pause menu. */
export function PlayHud({schoolName, onExit, fullscreen, toggleFullscreen, simulation = false, onSave}: {schoolName: string; onExit: () => void; fullscreen: boolean; toggleFullscreen: () => void; simulation?: boolean; onSave?: () => void}) {
  const p = usePlay()
  const saveState = useDesign(s => s.saveState)
  const design = useDesign(s => s.design)
  const sel = p.selectedId ? design.objects.find(o => o.id === p.selectedId) : undefined
  const selRoom = sel?.roomId ? design.rooms.find(r => r.id === sel.roomId) : undefined
  const [hints, setHints] = useState(true)
  // control hints fade out while exploring, and come back when the mode changes
  useEffect(() => { setHints(true); if (p.paused) return; const t = window.setTimeout(() => setHints(false), 6000); return () => window.clearTimeout(t) }, [p.mode, p.paused])
  useEffect(() => { if (!p.message) return; const t = window.setTimeout(() => usePlay.getState().set({message: ''}), 3500); return () => window.clearTimeout(t) }, [p.message])
  const [picked, setPicked] = useState('')
  // item name pops up over the hotbar for a moment whenever the selected item changes
  useEffect(() => { if (!p.pickNonce) return; setPicked(assetOf(p.hotbar[p.slot] ?? '').label); const t = window.setTimeout(() => setPicked(''), 1800); return () => window.clearTimeout(t) }, [p.pickNonce]) // eslint-disable-line react-hooks/exhaustive-deps
  const build = p.mode === 'build'
  const hud = !p.hideHud
  const saveText = saveState === 'saving' ? 'Saving…' : saveState === 'error' ? 'Save failed' : saveState === 'local' ? 'Saved on device' : 'Saved'
  return <div className={'sd-play' + (p.paused ? ' is-paused' : '')}>
    {!p.paused && <div className="sd-crosshair" aria-hidden="true"/>}
    {hud && <><div className="sd-play-tl"><strong>{schoolName || 'School'}</strong><span>{floorName(p.level)} · {p.where}</span>
      {p.fly && <span className="sd-play-fly"><Feather size={11}/> Flying</span>}
      {p.debug && <span className="sd-play-xyz">{p.coords}</span>}</div>
    <div className="sd-play-tr" role="group" aria-label="Play mode">
      <button type="button" className={!build ? 'is-active' : ''} onClick={() => p.set({mode: 'explore'})}><Footprints size={13}/> Explore</button>
      <button type="button" className={build ? 'is-active' : ''} onClick={() => p.set({mode: 'build'})}><Hammer size={13}/> Build</button>
    </div></>}
    {(p.target || p.message) && !p.paused && <div className={'sd-play-msg' + (build && !p.valid ? ' is-bad' : '')}>{p.message || (build ? p.target + ' · left-click selects' : p.target)}</div>}
    {hud && build && !p.paused && <div className="sd-hotbar" role="toolbar" aria-label="Hotbar">
      {picked && <div className="sd-hotbar-name" role="status">{picked}</div>}
      {p.hotbar.map((k, i) => <button key={i} type="button" className={'sd-slot' + (i === p.slot ? ' is-active' : '')} onClick={() => p.set({slot: i, pickNonce: p.pickNonce + 1})} title={assetOf(k).label} aria-label={(i === 9 ? 0 : i + 1) + ': ' + assetOf(k).label}>
        <ItemIcon assetKey={k} size={38}/><em>{i === 9 ? 0 : i + 1}</em></button>)}
      <small>{p.rot}° · {Math.round(p.scale * 100)}%{p.valid ? '' : ' · blocked'}</small>
    </div>}
    {hud && (hints || build) && !p.paused && <div className="sd-play-bl">
      <span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> move · <kbd>Mouse</kbd> look · <kbd>Space</kbd> jump · <kbd>Shift</kbd> run · <kbd>F</kbd> fly{p.fly ? <> (<kbd>Space</kbd> up, <kbd>C</kbd> down)</> : null} · <kbd>E</kbd> inventory · <kbd>B</kbd> {build ? 'explore' : 'build'} · <kbd>F1</kbd> hide HUD · <kbd>Tab</kbd> menu</span>
      {build ? <span><kbd>Right</kbd> place · <kbd>Left</kbd> select, hold to drag · <kbd>Del</kbd> delete · <kbd>Ctrl</kbd>+<kbd>Right</kbd> replace · <kbd>1–{p.hotbar.length >= 10 ? 0 : p.hotbar.length}</kbd> <kbd>Wheel</kbd> item · <kbd>R</kbd> rotate · <kbd>[</kbd><kbd>]</kbd> size · <kbd>Ctrl</kbd>+<kbd>D</kbd> duplicate · <kbd>Z</kbd> undo · <kbd>Ctrl+S</kbd> save</span>
        : <span><kbd>Wheel</kbd> walking speed ({p.speed.toFixed(1)}×) · <kbd>Left-click</kbd> shows what you are looking at</span>}
    </div>}
    {hud && <div className="sd-play-br"><button type="button" onClick={() => { p.set({inventory: true, mode: 'build'}); unlockPointer() }} title="Inventory (E)" aria-label="Inventory"><Backpack size={14}/></button><span className={'sd-play-save is-' + saveState}>{saveText}</span>
      <button type="button" onClick={() => unlockPointer()} title="Menu (Esc)" aria-label="Menu"><Settings2 size={14}/></button></div>}
    {hud && build && !p.paused && sel && <div className="sd-play-sel" aria-label="Selected object">
      <ItemIcon assetKey={sel.asset} size={42}/>
      <div><b>{sel.name}</b>
        <span>{sel.width.toFixed(2)} × {sel.depth.toFixed(2)} × {sel.height.toFixed(2)} m · {Math.round(sel.rotation)}°{sel.locked ? ' · locked' : ''}</span>
        {(selRoom || isSeatingBench(sel.asset)) && <span>{selRoom ? roomCode(design, selRoom) : 'Not in a room'}{isSeatingBench(sel.asset) ? ' · ' + benchCapacity(sel) + ' exam seat' + (benchCapacity(sel) > 1 ? 's' : '') + (sel.benchNumber ? ' · bench ' + sel.benchNumber : '') : ''}</span>}
        <small><kbd>R</kbd> rotate · <kbd>[</kbd><kbd>]</kbd> size · <kbd>Ctrl+D</kbd> copy · <kbd>Del</kbd> delete</small></div>
    </div>}
    {p.inventory && <Inventory simulation={simulation}/>}
    {p.paused && !p.inventory && <div className="sd-play-menu" role="dialog" aria-label="Paused">
      <div className="sd-play-card">
        <h2>{simulation ? 'Simulation Mode · ' + (schoolName || 'School') : (schoolName || 'School') + ' · first person'}</h2>
        <p>{floorName(p.level)} · {p.where}</p>
        <button type="button" id="sd-play-resume" className="is-primary" onClick={() => lockPointer()}><MousePointer2 size={15}/> {p.where ? 'Resume' : 'Click to play'}</button>
        <div className="sd-play-modes">
          <button type="button" className={!build ? 'is-active' : ''} onClick={() => p.set({mode: 'explore'})}><Footprints size={14}/> Explore: walk the finished school</button>
          <button type="button" className={build ? 'is-active' : ''} onClick={() => p.set({mode: 'build'})}><Hammer size={14}/> Build: place and remove things</button>
          <button type="button" onClick={() => p.set({inventory: true, mode: 'build'})}><Backpack size={14}/> Open inventory (E): blocks, furniture, decor</button>
        </div>
        <label className="sd-play-toggle"><input type="checkbox" checked={p.fly} onChange={e => p.set({fly: e.target.checked})}/> Fly (F): no gravity, Space up, C down</label>
        <label>Mouse sensitivity <input type="range" min={0.3} max={2.5} step={0.1} value={p.sensitivity} onChange={e => p.set({sensitivity: Number(e.target.value)})}/> <b>{p.sensitivity.toFixed(1)}</b></label>
        <label>Walking speed <input type="range" min={0.4} max={3} step={0.1} value={p.speed} onChange={e => p.set({speed: Number(e.target.value)})}/> <b>{p.speed.toFixed(1)}×</b></label>
        {build && <div className="sd-play-slots">
          <h3>Hotbar</h3>
          {p.hotbar.map((k, i) => <label key={i}><em>{i === 9 ? 0 : i + 1}</em>
            <select value={k} onChange={e => { const hb = [...p.hotbar]; hb[i] = e.target.value; p.set({hotbar: hb}) }}>
              {ASSETS.filter(a => (a.special !== 'room' || a.key === k || a.key.startsWith('room_')) && (!simulation || a.key === k || inSimulation(a))).map(a => <option key={a.key} value={a.key}>{a.category} · {a.label}</option>)}
            </select></label>)}
        </div>}
        {onSave && <button type="button" className="sd-play-sync" onClick={onSave} disabled={saveState === 'saving'}><Save size={14}/> {saveState === 'saving' ? 'Saving…' : 'Save and update Seat Allotment (Ctrl+S)'}</button>}
        <div className="sd-play-actions">
          <button type="button" onClick={toggleFullscreen}>{fullscreen ? <><Minimize size={14}/> Exit full screen</> : <><Maximize size={14}/> Full screen</>}</button>
          <button type="button" onClick={onExit}><LogOut size={14}/> {simulation ? 'Exit simulation' : 'Back to editor'}</button>
        </div>
        <p className="sd-play-note">Everything you build is saved to the same school design as the editor. Rooms, floors, benches and exam seating stay linked.</p>
      </div>
    </div>}
  </div>
}
