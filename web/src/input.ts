import { clamp } from './world'

/** Every axis runs from -1 to 1. */
export type Controls = { forward: number; turn: number; lift: number; boost: boolean }

// No Ctrl on purpose: Ctrl+W would close the tab.
const KEYS: Record<string, [keyof Omit<Controls, 'boost'>, number]> = {
  KeyW: ['forward', 1], ArrowUp: ['forward', 1], KeyS: ['forward', -1], ArrowDown: ['forward', -1],
  KeyA: ['turn', -1], ArrowLeft: ['turn', -1], KeyD: ['turn', 1], ArrowRight: ['turn', 1],
  Space: ['lift', 1], KeyE: ['lift', 1], KeyC: ['lift', -1], KeyQ: ['lift', -1],
}
const dead = (v: number) => (Math.abs(v) < 0.14 ? 0 : v)

/** Keyboard, gamepad, touch and mouse in one set of controls. */
export class Input {
  readonly controls: Controls = { forward: 0, turn: 0, lift: 0, boost: false }
  dragging = false
  enabled = false
  onDrag: (dx: number) => void = () => {}
  /** Someone is trying to fly although we have not taken off yet. */
  onEager: () => void = () => {}
  /** Single-press actions by key code. */
  readonly actions: Record<string, () => void> = {}
  private down = new Set<string>()
  private touch = { x: 0, y: 0, climb: 0, boost: false }
  private wheel = 0
  private padView = false
  private armed = true

  constructor(surface: HTMLElement) {
    addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const typing = (e.target as HTMLElement).closest?.('button, a, input')
      if (typing && (e.code === 'Space' || e.code === 'Enter')) return
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault()
      if (!e.repeat) this.actions[e.code]?.()
      // A key still held from before the menu opened must not take off again by itself.
      if (this.enabled || !e.repeat) this.down.add(e.code)
    })
    addEventListener('keyup', (e) => this.down.delete(e.code))
    addEventListener('blur', () => this.down.clear())

    let last = 0, id = -1
    surface.addEventListener('pointerdown', (e) => {
      if (id !== -1) return
      id = e.pointerId; last = e.clientX; this.dragging = true
      surface.setPointerCapture(id)
    })
    surface.addEventListener('pointermove', (e) => {
      if (e.pointerId !== id) return
      this.onDrag(e.clientX - last); last = e.clientX
    })
    const end = (e: PointerEvent) => { if (e.pointerId === id) { id = -1; this.dragging = false } }
    surface.addEventListener('pointerup', end)
    surface.addEventListener('pointercancel', end)
    surface.addEventListener('wheel', (e) => {
      e.preventDefault()
      this.wheel = clamp(this.wheel + e.deltaY * 0.003, -1, 1)
    }, { passive: false })
  }

  bindStick(el: HTMLElement) {
    const knob = el.firstElementChild as HTMLElement
    let id = -1
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect(), max = r.width / 2
      let x = (e.clientX - r.left - max) / max, y = (e.clientY - r.top - max) / max
      const l = Math.max(1, Math.hypot(x, y))
      x /= l; y /= l
      this.touch.x = x; this.touch.y = -y
      knob.style.transform = `translate(${x * max * 0.62}px, ${y * max * 0.62}px)`
    }
    el.addEventListener('pointerdown', (e) => { id = e.pointerId; el.setPointerCapture(id); move(e) })
    el.addEventListener('pointermove', (e) => { if (e.pointerId === id) move(e) })
    const end = () => { id = -1; this.touch.x = this.touch.y = 0; knob.style.transform = '' }
    el.addEventListener('pointerup', end)
    el.addEventListener('pointercancel', end)
  }

  bindHold(el: HTMLElement, what: 'up' | 'down' | 'boost') {
    const set = (on: boolean) => {
      el.classList.toggle('held', on)
      if (what === 'boost') this.touch.boost = on
      else this.touch.climb = on ? (what === 'up' ? 1 : -1) : 0
    }
    el.addEventListener('pointerdown', (e) => { el.setPointerCapture(e.pointerId); set(true) })
    el.addEventListener('pointerup', () => set(false))
    el.addEventListener('pointercancel', () => set(false))
    el.addEventListener('contextmenu', (e) => e.preventDefault())
  }

  /** Hands the controls back to the menu until someone flies again. */
  release() { this.enabled = this.armed = false; this.down.clear() }

  update(dt: number) {
    const c = this.controls
    c.forward = this.touch.y; c.turn = this.touch.x; c.lift = this.touch.climb + this.wheel
    c.boost = this.touch.boost || this.down.has('ShiftLeft') || this.down.has('ShiftRight')
    this.wheel *= this.enabled ? Math.exp(-3 * dt) : 0
    for (const code of this.down) { const k = KEYS[code]; if (k) c[k[0]] += k[1] }
    const pad = navigator.getGamepads?.().find((p) => p?.connected)
    if (pad) {
      const held = (i: number) => pad.buttons[i]?.value ?? 0
      c.turn += dead(pad.axes[0]); c.forward -= dead(pad.axes[1])
      c.lift += held(7) - held(6)
      c.boost ||= held(0) > 0.5
      if (Math.abs(dead(pad.axes[2] ?? 0))) this.onDrag(pad.axes[2] * dt * 260)
      const view = !!pad.buttons[3]?.pressed
      if (view && !this.padView) this.actions.KeyV?.()
      this.padView = view
    }
    if (!this.enabled) {
      const moving = !!(c.forward || c.turn || c.lift || c.boost)
      if (moving && this.armed) this.onEager()
      else if (!moving) this.armed = true
    }
    for (const k of ['forward', 'turn', 'lift'] as const) c[k] = this.enabled ? clamp(c[k], -1, 1) : 0
    if (!this.enabled) c.boost = false
  }
}
