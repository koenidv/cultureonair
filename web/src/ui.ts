import type { Country } from './countries'
import type { Radio } from './radio'
import { Curator } from './curator'

const svg = (d: string, fill = true) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true" ${fill ? 'fill="currentColor"' : 'fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"'}>${d}</svg>`
const ICON = {
  play: svg('<path d="M8 5.6c0-1.2 1.3-1.9 2.3-1.3l9.3 6.2c.9.6.9 2 0 2.6l-9.3 6.2c-1 .7-2.3 0-2.3-1.2z"/>'),
  pause: svg('<rect x="6" y="4.5" width="4.4" height="15" rx="1.8"/><rect x="13.6" y="4.5" width="4.4" height="15" rx="1.8"/>'),
  next: svg('<path d="M5 6.4c0-1.1 1.2-1.8 2.2-1.2l7.6 5.1c.9.6.9 1.9 0 2.5l-7.6 5.1c-1 .6-2.2 0-2.2-1.2z"/><rect x="16.4" y="5" width="3.2" height="14" rx="1.6"/>'),
  list: svg('<path d="M4 7h16M4 12h16M4 17h10"/>', false),
  view: svg('<path d="m12 3 8.5 4.7L12 12.4 3.5 7.7z"/><path d="m3.5 12.3 8.5 4.7 8.5-4.7M3.5 16.6 12 21.3l8.5-4.7" opacity=".55"/>', false),
  sound: svg('<path d="M4 9.5h3.5L12 5.5v13l-4.500-4H4z"/><path d="M15.500 9a4.200 4.200 0 0 1 0 6M18 6.500a7.800 7.800 0 0 1 0 11"/>', false),
  muted: svg('<path d="M4 9.500h3.500L12 5.500v13l-4.500-4H4z"/><path d="m16 9.500 5 5m0-5-5 5"/>', false),
  up: svg('<path d="m6 14.500 6-6 6 6"/>', false),
  down: svg('<path d="m6 9.500 6 6 6-6"/>', false),
  boost: svg('<path d="M13.500 2.500 5 13.500h5.500L9.500 21.500 19 9.800h-6z"/>'),
}

// Lines are carried over from the Unity version's DialogMessages asset.
const AUTO = ["I'm switching frequencies to {0}!", 'Switching you over to {0}!', 'Welcome to {0}!', "Let's hear the vibes of {0}!",
  "Let's groove with {0}!", "Let's explore what {0} is listening to!", 'Connecting you to {0}!', "Let's vibe together with {0}!"]
const ASK = ['Welcome to {0}! Switch over?', 'Switch frequencies to {0}?', 'Switch over to {0}?', 'Connect to {0}?', 'Explore the audio of {0}?']

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)]
const line = (template: string, c: Country) => template.replace('{0}', `<b>${esc(c.c_name)}</b>`)
/** Every station gets its own, always identical, spot on the dial. */
const frequency = (c: Country) => {
  let h = 0
  for (const ch of c.c_id) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return (87.6 + (h % 204) / 10).toFixed(1)
}

export class UI {
  readonly touch = matchMedia('(pointer: coarse)').matches
  onStart: () => void = () => {}
  onView: () => void = () => {}
  readonly root = document.getElementById('ui')!
  private $ = <T extends HTMLElement>(s: string) => this.root.querySelector<T>(s)!
  private strip!: CanvasRenderingContext2D
  private curator: Curator
  private clock = performance.now()
  private auto = localStorage.getItem('auto-switch') !== 'no'
  private pending: (() => void) | null = null
  private onHide: (() => void) | null = null
  private timer = 0
  private shown = ''

  constructor(private radio: Radio) {
    this.root.innerHTML = `
      <section class="intro">
        <h1>culture<i>/</i>on<i>/</i>air</h1>
        <p>Explore what the world is listening to.<br>In a tiny helicopter.</p>
        <button class="go" disabled><span>Warming up the rotor…</span></button>
        <ul class="keys">${this.touch
          ? '<li>Left stick to fly</li><li>Arrows to climb</li><li>Drag to look around</li>'
          : '<li><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> fly</li><li><kbd>Space</kbd><kbd>C</kbd> up, down</li><li><kbd>Shift</kbd> turbo</li><li><kbd>V</kbd> map</li><li><kbd>N</kbd> next song</li>'}</ul>
        <a class="by" href="https://koeni.dev" target="_blank" rel="noopener">by <b>Florian König</b></a>
      </section>

      <header>
        <canvas class="compass" width="640" height="72" aria-hidden="true"></canvas>
        <div class="over" aria-live="polite"></div>
      </header>
      <nav>
        <button class="round view" aria-label="Switch camera" title="Switch camera (V)">${ICON.view}</button>
        <button class="round mute" aria-label="Mute" title="Mute (X)">${ICON.sound}</button>
      </nav>

      <aside class="radio" aria-label="Radio">
        <div class="list" hidden><h2></h2><ol></ol>
          <a class="deezer" target="_blank" rel="noopener">Playlist on Deezer</a></div>
        <div class="now">
          <div class="cover"><img alt="" /><div class="bars"><i></i><i></i><i></i><i></i></div></div>
          <div class="meta"><div class="station"><b></b><span></span></div><div class="title"></div><div class="artist"></div></div>
          <div class="buttons">
            <button class="toggle" aria-label="Play">${ICON.play}</button>
            <button class="next" aria-label="Next song" title="Next song (N)">${ICON.next}</button>
            <button class="more" aria-label="Show songs" aria-expanded="false">${ICON.list}</button>
          </div>
          <div class="time"><i></i></div>
        </div>
      </aside>

      <aside class="atc" aria-live="polite">
        <div class="bubble"><small>Air Tune Curator</small><p></p>
          <div class="row"><button class="switch">Switch</button>
          <label><input type="checkbox" ${this.auto ? 'checked' : ''}/><span></span>Auto-switch</label></div>
          <div class="count"><i></i></div></div>
        <div class="man"><canvas aria-hidden="true"></canvas></div>
      </aside>

      <div class="touch ph-no-capture" ${this.touch ? '' : 'hidden'}>
        <div class="stick"><i></i></div>
        <div class="lift"><button class="round" data-hold="up" aria-label="Climb">${ICON.up}</button>
        <button class="round" data-hold="down" aria-label="Sink">${ICON.down}</button></div>
        <button class="round boost" data-hold="boost" aria-label="Boost">${ICON.boost}</button>
      </div>`
    this.curator = new Curator(this.$('.man canvas'), this.touch)
    this.strip = this.$<HTMLCanvasElement>('.compass').getContext('2d')!

    this.$('.go').onclick = () => this.onStart()
    this.$('.view').onclick = () => this.onView()
    this.$('.mute').onclick = () => radio.mute()
    this.$('.toggle').onclick = () => radio.toggle()
    this.$('.next').onclick = () => radio.step(1)
    this.$('.more').onclick = (e) => {
      const list = this.$('.list'), open = list.hidden
      list.hidden = !open
      ;(e.currentTarget as HTMLElement).setAttribute('aria-expanded', String(open))
    }
    this.$('.switch').onclick = () => this.accept()
    this.$<HTMLInputElement>('.atc input').onchange = (e) => {
      this.auto = (e.target as HTMLInputElement).checked
      localStorage.setItem('auto-switch', this.auto ? 'yes' : 'no')
      if (this.auto) this.accept()
    }
    this.$('ol').onclick = (e) => {
      const li = (e.target as HTMLElement).closest('button')
      if (!li) return
      const i = Number(li.dataset.i)
      i === radio.index ? radio.toggle() : radio.play(i)
    }
    // Keep keyboard focus on flying after a click.
    this.root.addEventListener('click', (e) => { if ((e as PointerEvent).detail) (document.activeElement as HTMLElement)?.blur() })
    radio.onChange = () => this.renderRadio()
  }

  ready() {
    const b = this.$<HTMLButtonElement>('.go')
    b.disabled = false
    b.innerHTML = '<span>Take off</span>'
  }

  fail(message: string) { this.$('.go').innerHTML = `<span>${esc(message)}</span>` }

  pause() {
    document.body.classList.remove('flying')
    this.cancel()
    this.$('.go').innerHTML = '<span>Keep flying</span>'
  }
  resume() { document.body.classList.add('flying') }

  start() {
    this.resume()
    this.say(this.touch
      ? 'Use the stick to fly around the world and hear what everyone is listening to!'
      : 'Use <b>WASD</b> to fly around the world and hear what everyone is listening to!',
    { waving: true, seconds: 7, toggle: false })
  }

  // --- air tune curator ---------------------------------------------------------------------

  /** Returns true when the switch will happen by itself. */
  offer(country: Country, accept: () => void) {
    if (this.auto && !country.ocean) {
      this.say(line(pick(AUTO), country), { seconds: 2, then: accept })
      return true
    }
    this.say(line(pick(ASK), country), { seconds: 7, action: accept })
    return false
  }

  cancel() { this.pending = this.onHide = null; this.hide() }

  private accept() {
    const run = this.pending ?? this.onHide
    this.pending = this.onHide = null
    run?.()
    this.hide()
  }

  private say(html: string, o: { waving?: boolean; seconds: number; action?: () => void; then?: () => void; toggle?: boolean }) {
    clearTimeout(this.timer)
    const box = this.$('.atc')
    this.pending = o.action ?? null
    this.onHide = o.then ?? null
    this.$('.atc p').innerHTML = html
    this.curator.say(Math.min(o.seconds * 0.6, 3.5), o.waving)
    this.$('.switch').hidden = !o.action
    this.$('.row').hidden = o.toggle === false
    const bar = this.$('.count i')
    bar.style.animation = 'none'
    void bar.offsetWidth
    bar.style.animation = `count ${o.seconds}s linear forwards`
    box.classList.add('show')
    this.timer = window.setTimeout(() => { const f = this.onHide; this.onHide = this.pending = null; this.hide(); f?.() }, o.seconds * 1000)
  }

  private hide() { clearTimeout(this.timer); this.$('.atc').classList.remove('show') }

  // --- radio ----------------------------------------------------------------------------------

  tuned(country: Country) {
    this.$('.station b').textContent = country.c_name
    this.$('.station span').textContent = `${frequency(country)} FM`
    this.$('.radio').classList.add('show')
  }

  private renderRadio() {
    const { radio } = this, { song, station, state } = radio
    const box = this.$('.radio')
    box.dataset.state = state
    this.$('.mute').innerHTML = radio.muted ? ICON.muted : ICON.sound
    this.$('.mute').setAttribute('aria-pressed', String(radio.muted))
    const on = state === 'playing' || state === 'loading'
    this.$('.toggle').innerHTML = on ? ICON.pause : ICON.play
    this.$('.toggle').setAttribute('aria-label', on ? 'Pause' : 'Play')
    if (state === 'silent') {
      this.$('.title').textContent = 'No signal here'
      this.$('.artist').textContent = 'Fly on, the next station is close'
      this.$('.cover img').removeAttribute('src')
      this.$('ol').innerHTML = ''
      this.shown = ''
      return
    }
    if (state === 'loading' && !song) {
      this.$('.title').textContent = 'Tuning in…'
      this.$('.artist').textContent = ''
    }
    if (!station || !song) return
    const key = `${station.country.c_id}:${song.id}:${state}:${station.songs.length}`
    if (key === this.shown) return
    this.shown = key
    this.$('.title').textContent = song.title
    this.$('.artist').textContent = song.artist
    this.$<HTMLImageElement>('.cover img').src = song.cover
    this.$('.list h2').textContent = station.playlist
    this.$<HTMLAnchorElement>('.deezer').href = station.link
    this.$('ol').innerHTML = station.songs.map((s, i) => `<li${i === radio.index ? ` class="on"` : ''}><button data-i="${i}">
      <img src="${esc(s.cover)}" alt="" loading="lazy" /><span><b>${esc(s.title)}</b>${esc(s.artist)}</span>
      ${i === radio.index && on ? ICON.pause : ICON.play}</button></li>`).join('')
  }

  // --- every frame ----------------------------------------------------------------------------

  private drawn = NaN

  frame(heading: number, over: string) {
    const now = performance.now()
    if (this.$('.atc').classList.contains('show')) this.curator.update(Math.min((now - this.clock) / 1000, 0.05))
    this.clock = now
    this.$('.time i').style.transform = `scaleX(${this.radio.progress})`
    const label = this.$('.over')
    if (label.textContent !== over) label.textContent = over
    if (Math.abs(heading - this.drawn) < 0.1) return
    this.drawn = heading
    const c = this.strip, W = 640, H = 72, scale = 4.2
    c.clearRect(0, 0, W, H)
    c.textAlign = 'center'
    for (let a = Math.ceil((heading - 80) / 15) * 15; a <= heading + 80; a += 15) {
      const x = W / 2 + (a - heading) * scale, d = ((a % 360) + 360) % 360
      const name = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' }[d]
      c.globalAlpha = Math.max(0, 1 - Math.abs(x - W / 2) / 290)
      c.fillStyle = d === 0 ? '#ffd23f' : '#fff'
      if (name) {
        c.font = `${name.length === 1 ? 700 : 600} ${name.length === 1 ? 34 : 24}px Jost, sans-serif`
        c.fillText(name, x, 46)
      } else { c.beginPath(); c.roundRect(x - 2, 28, 4, 14, 2); c.fill() }
    }
    c.globalAlpha = 1
    c.fillStyle = '#ffd23f'
    c.beginPath(); c.moveTo(W / 2 - 9, 58); c.lineTo(W / 2 + 9, 58); c.lineTo(W / 2, 69); c.fill()
  }
}
