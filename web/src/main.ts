import './style.css'
import * as THREE from 'three'
import { ChunkGrid, ease, shared } from './world'
import { COUNTRIES, CountryMap, type Country } from './countries'
import { Terrain } from './terrain'
import { Borders } from './borders'
import { Wind } from './wind'
import { Clouds, createSky, Props } from './scenery'
import { ChaseCamera, Flight } from './flight'
import { Notes } from './notes'
import { Input } from './input'
import { Radio } from './radio'
import { UI } from './ui'
import { Resolution } from './resolution'
import { track } from './track'

const canvas = document.getElementById('scene') as HTMLCanvasElement
const radio = new Radio()
const ui = new UI(radio)
const params = new URLSearchParams(location.search)

boot().catch((e) => {
  console.error(e)
  const webgl = !!canvas.getContext('webgl2')
  ui.fail(webgl ? 'Something broke, please reload' : 'This needs a browser with WebGL 2')
  track('failed', { reason: webgl ? 'error' : 'no_webgl2', message: String(e).slice(0, 200), touch: ui.touch })
})

async function boot() {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace // shaders already write display colours
  const small = ui.touch || renderer.capabilities.maxTextureSize < 4096

  const bin = (name: string) => fetch(`${import.meta.env.BASE_URL}planet/${name}`).then((r) => {
    if (!r.ok) throw new Error(`${name}: ${r.status}`)
    return r.arrayBuffer()
  })
  const loader = new THREE.TextureLoader()
  const map = async (name: string) => {
    const t = await loader.loadAsync(`${import.meta.env.BASE_URL}planet/${name}${small ? '_2k' : ''}.webp`)
    t.colorSpace = THREE.NoColorSpace
    t.wrapS = THREE.RepeatWrapping
    t.anisotropy = Math.min(small ? 2 : 4, renderer.capabilities.getMaxAnisotropy())
    return t
  }
  const [color, shape, relief, props, ids, outlines] = await Promise.all([
    map('color'), map('shape'), map('relief'), bin('props.bin'), bin('countries.bin'), bin('borders.bin'),
    document.fonts.load('700 40px Jost').catch(() => null),
  ])

  const countries = new CountryMap(ids)
  const scene = new THREE.Scene()
  const terrain = new Terrain({ color, shape, relief }, countries, small)
  const borders = new Borders(outlines, shape)
  const scenery = new Props(props, small), clouds = new Clouds()
  const start = params.get('at')?.split(',').map(Number)
  const flight = new Flight({ lat: start?.[0] ?? 38.72, lon: start?.[1] ?? -9.35 }, start?.[2] ?? 48) // over Lisbon
  if (start?.[3]) flight.elevation = start[3]
  const chase = new ChaseCamera(flight), notes = new Notes(), wind = new Wind(), grid = new ChunkGrid()
  scene.add(createSky(), terrain.group, borders.group, scenery.group, clouds.group, flight.object, notes.group, wind.mesh)

  // --- what gets reported about a visit ---
  const visit = { seconds: 0, reported: 0, countries: new Set<string>(), turbo: false, map: false }
  const toggleView = () => {
    chase.toggle()
    if (chase.view === 'map') visit.map = true
  }

  const input = new Input(canvas)
  input.onDrag = (dx) => chase.orbit(dx)
  input.actions.Enter = () => ui.onStart()
  input.actions.KeyV = () => { if (input.enabled) toggleView() }
  input.actions.KeyM = input.actions.KeyV
  input.actions.KeyX = () => { if (input.enabled) radio.mute() }
  input.actions.KeyP = () => { if (input.enabled) radio.toggle() }
  input.actions.KeyN = () => { if (input.enabled) radio.step(1) }
  input.actions.Escape = () => { if (input.enabled) pause(); else if (tuned) ui.onStart() }
  input.bindStick(ui.root.querySelector('.stick')!)
  ui.root.querySelectorAll<HTMLElement>('[data-hold]').forEach((el) => input.bindHold(el, el.dataset.hold as 'up'))

  // --- which country are we over, and which one is on air ---
  let hovered = 0, tuned = 0
  const byId = (id: number): Country => COUNTRIES[id - 1]
  let how: 'start' | 'auto' | 'manual' = 'start'
  const tune = (id: number, by: typeof how) => {
    tuned = id
    how = by
    terrain.select(id)
    borders.select(id, flight.up)
    ui.tuned(byId(id))
    void radio.tune(byId(id))
  }
  const watchBorders = () => {
    const id = countries.idAt(flight.coord)
    if (!id || id === hovered || !byId(id)) return
    hovered = id
    if (id === tuned) return ui.cancel()
    const auto = ui.offer(byId(id), () => { if (hovered === id) tune(id, auto ? 'auto' : 'manual') })
    if (auto) radio.prepare(byId(id)).catch(() => {})
  }

  radio.onStation = (country, source) => {
    if (source !== 'silent') visit.countries.add(country.c_id)
    track('station', { country: country.c_name, country_id: country.c_id, how, source })
  }

  flight.onBoost = () => { visit.turbo = true; radio.ignite() }
  ui.onView = toggleView
  ui.onStart = () => {
    if (input.enabled) return
    radio.unlock()
    chase.view = view
    input.enabled = true
    if (tuned) { ui.resume(); radio.release(); return }
    ui.start()
    track('started', { waited_s: Math.round((performance.now() - readyAt) / 1000), touch: ui.touch })
    hovered = countries.idAt(flight.coord) || 1
    tune(hovered, 'start')
  }

  input.onEager = () => ui.onStart()

  let view: 'chase' | 'map' = 'chase'
  const pause = () => {
    if (chase.view !== 'intro') view = chase.view
    chase.view = 'intro'
    input.release()
    ui.pause()
    radio.hold()
    hovered = tuned // whatever was on offer is asked again after the break
  }

  const resolution = new Resolution(small)
  const resize = () => {
    renderer.setDrawingBufferSize(innerWidth, innerHeight, resolution.ratio)
    chase.camera.aspect = innerWidth / innerHeight
    chase.camera.updateProjectionMatrix()
  }
  addEventListener('resize', resize)
  resize()

  // Phones often never say goodbye, so this reports every time the page is hidden. Totals only grow: the last one counts.
  const report = () => {
    if (visit.seconds - visit.reported < 1) return
    visit.reported = visit.seconds
    track('flight', {
      seconds: Math.round(visit.seconds), countries: visit.countries.size, songs: radio.heard.size,
      turbo: visit.turbo, map: visit.map, resolution: resolution.scale, touch: ui.touch,
    }, true)
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) report() })
  addEventListener('pagehide', report)

  // The key light follows the camera from behind its left shoulder, so it is a bright morning wherever you fly.
  const side = new THREE.Vector3(), key = new THREE.Vector3()
  let last = performance.now(), readyAt = 0
  const frame = (now: number) => {
    const raw = (now - last) / 1000, dt = Math.min(raw, 0.05)
    last = now
    shared.uTime.value += dt
    input.update(dt)
    flight.update(dt, input.controls)
    chase.update(dt, flight, input.dragging)
    flight.object.updateMatrixWorld()
    wind.update(flight, chase.steady)
    flight.setScale(chase.view === 'map' ? 2.1 : 1, dt)
    key.set(-0.95, 0.35, 0.75).applyQuaternion(chase.camera.quaternion)
    key.addScaledVector(flight.up, -key.dot(flight.up)).normalize()
    side.lerp(key, side.lengthSq() ? ease(0.9, dt) : 1).addScaledVector(flight.up, -side.dot(flight.up)).normalize()
    shared.uSun.value.copy(flight.up).multiplyScalar(0.95).add(side).normalize()
    if (input.enabled) { visit.seconds += Math.min(raw, 1); watchBorders() }
    grid.update(chase.camera)
    terrain.update(grid, dt, flight.elevation, radio.state === 'playing' ? 1 : 0)
    scenery.update(grid)
    clouds.update(grid)
    borders.update(dt, grid)
    radio.wind(flight.boost)
    notes.update(dt, radio.state === 'playing', flight.object, flight.up)
    ui.frame(flight.heading, hovered ? byId(hovered).c_name : '')
    if (resolution.watch(raw)) resize() // clears the canvas, so it has to come before drawing
    renderer.render(scene, chase.camera)
  }
  await renderer.compileAsync(scene, chase.camera) // no hiccups when something appears for the first time
  last = performance.now()
  renderer.setAnimationLoop(frame)
  ui.ready()
  readyAt = performance.now()
  track('ready', { load_ms: Math.round(readyAt), touch: ui.touch })
  if (import.meta.env.DEV) Object.assign(window, { game: { flight, chase, radio, renderer, scene, input, tune } })
}
