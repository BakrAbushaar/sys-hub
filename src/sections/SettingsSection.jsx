import React from 'react'
import { LEVEL_COLOR } from '../health.js'

const ACCENTS = [
  ['blue', '#0b57d0', 'Blue'],
  ['clay', '#c96442', 'Clay'],
  ['violet', '#6a4ce2', 'Violet'],
  ['pink', '#bf3989', 'Pink'],
  ['graphite', '#57606a', 'Graphite']
]

const METRICS = [
  ['cpu', 'Processor load'],
  ['mem', 'Memory in use'],
  ['disk', 'Drive fullness']
]

function Seg({ value, options, onChange, label }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} role="radio" aria-checked={value === v} className={value === v ? 'seg-on' : ''} onClick={() => onChange(v)}>{text}</button>
      ))}
    </div>
  )
}

export default function SettingsSection({ config, setConfig }) {
  const ui = config.ui
  const setUi = (patch) => setConfig({ ui: patch })

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Settings</h1>
          <p>Make SysHub look and warn the way you like. Changes save instantly.</p>
        </div>
      </header>

      <h2 className="section-title">Appearance</h2>
      <div className="spec">
        <div className="set-row">
          <span>Theme</span>
          <Seg label="Theme" value={ui.theme} onChange={(theme) => setUi({ theme })} options={[['system', 'Match Windows'], ['light', 'Light'], ['dark', 'Dark']]} />
        </div>
        <div className="set-row">
          <span>Accent colour<small>Green, yellow and red are kept for health.</small></span>
          <div className="swatches" role="radiogroup" aria-label="Accent colour">
            {ACCENTS.map(([id, hex, name]) => (
              <button key={id} className="swatch" style={{ background: hex }} title={name} aria-label={name} aria-pressed={ui.accent === id} onClick={() => setUi({ accent: id })} />
            ))}
          </div>
        </div>
        <div className="set-row">
          <span>Density</span>
          <Seg label="Density" value={ui.density} onChange={(density) => setUi({ density })} options={[['comfortable', 'Comfortable'], ['compact', 'Compact']]} />
        </div>
        <div className="set-row">
          <span>Storage page<small>Classic shows the plain drive list, without the space map and folder scanner.</small></span>
          <Seg label="Storage page view" value={ui.storageView || 'map'} onChange={(storageView) => setUi({ storageView })} options={[['map', 'Space map'], ['classic', 'Classic list']]} />
        </div>
      </div>

      <h2 className="section-title">Health colours</h2>
      <div className="spec">
        {METRICS.map(([key, name]) => {
          const warn = config.thresholds[key]
          const crit = config.critical[key]
          return (
            <div className="set-row" key={key}>
              <span>{name}<small>Green below {warn}%, yellow from {warn}%, red from {crit}%.</small></span>
              <div>
                <div className="zones" aria-hidden>
                  <i style={{ width: `${warn}%`, background: LEVEL_COLOR.ok }} />
                  <i style={{ width: `${crit - warn}%`, background: LEVEL_COLOR.warn }} />
                  <i style={{ width: `${100 - crit}%`, background: LEVEL_COLOR.bad }} />
                </div>
                <div className="zone-inputs">
                  <label>Yellow from {warn}%
                    <input type="range" min="10" max={crit} value={warn} aria-label={`${name}: yellow from`}
                      onChange={(e) => setConfig({ thresholds: { [key]: Math.min(Number(e.target.value), crit) } })} />
                  </label>
                  <label>Red from {crit}%
                    <input type="range" min={warn} max="100" value={crit} aria-label={`${name}: red from`}
                      onChange={(e) => setConfig({ critical: { [key]: Math.max(Number(e.target.value), warn) } })} />
                  </label>
                </div>
              </div>
            </div>
          )
        })}
      </div>

      <h2 className="section-title">Live data</h2>
      <div className="spec">
        <div className="set-row">
          <span>Update every</span>
          <Seg label="Update interval" value={config.refreshMs} onChange={(refreshMs) => setConfig({ refreshMs })} options={[[1000, '1 s'], [2000, '2 s'], [5000, '5 s'], [10000, '10 s']]} />
        </div>
        <div className="set-row">
          <span>Temperature</span>
          <Seg label="Temperature unit" value={config.tempUnit} onChange={(tempUnit) => setConfig({ tempUnit })} options={[['c', '°C'], ['f', '°F']]} />
        </div>
      </div>
    </div>
  )
}
