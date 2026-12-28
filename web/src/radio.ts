import type { Country } from './countries'

export type Song = { id: number; title: string; artist: string; cover: string; preview: string; link: string }
export type Station = { country: Country; playlist: string; link: string; songs: Song[]; spare: Song[] }

/** Where a station's songs came from. Anything but `playlist` means the id in countries.json needs a look. */
export type Source = 'playlist' | 'search' | 'worldwide' | 'silent'

const WORLDWIDE = '3155776842'
const LIST_SIZE = 6
const FRESH = 5 * 60_000 // preview links are signed and expire

let calls = 0
/** Deezer sends no CORS headers but speaks JSONP, so no proxy is needed. */
function deezer<T>(path: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const name = `__deezer${calls++}`, script = document.createElement('script')
    const scope = window as unknown as Record<string, unknown>
    const done = () => { clearTimeout(timer); script.remove(); scope[name] = () => delete scope[name] }
    const timer = setTimeout(() => { done(); reject(new Error('Deezer timed out')) }, 9000)
    scope[name] = (data: T & { error?: { message: string } }) => {
      done()
      data.error ? reject(new Error(data.error.message)) : resolve(data)
    }
    script.onerror = () => { done(); reject(new Error('Deezer unreachable')) }
    script.src = `https://api.deezer.com/${path}${path.includes('?') ? '&' : '?'}output=jsonp&callback=${name}`
    document.head.append(script)
  })
}

type Track = { id: number; title_short?: string; title: string; link: string; preview: string; artist: { name: string }; album: { cover_medium: string } }

async function playlist(id: string) {
  const p = await deezer<{ title: string; tracks: { data: Track[] } }>(`playlist/${id}`)
  const songs = p.tracks.data.filter((t) => t.preview).slice(0, 40).map((t): Song => ({
    id: t.id, title: t.title_short || t.title, artist: t.artist.name, cover: t.album.cover_medium, preview: t.preview, link: t.link,
  }))
  if (!songs.length) throw new Error(`Playlist ${id} has nothing to play`)
  return { playlist: p.title, link: `https://www.deezer.com/playlist/${id}`, songs }
}

async function find(country: Country): Promise<Awaited<ReturnType<typeof playlist>> & { source: Source }> {
  try { return { ...await playlist(country.p_id), source: 'playlist' } } catch (e) { console.warn(country.c_name, e) }
  try {
    const { data } = await deezer<{ data: { id: number; title: string }[] }>(`search/playlist?q=${encodeURIComponent(`Top 100 ${country.c_name}`)}`)
    const name = country.c_name.toLowerCase()
    const hit = data.find((d) => /top/i.test(d.title) && d.title.toLowerCase().includes(name)) ?? data[0]
    if (hit) return { ...await playlist(String(hit.id)), source: 'search' }
  } catch (e) { console.warn(country.c_name, e) }
  return { ...await playlist(WORLDWIDE), source: 'worldwide' }
}

export class Radio {
  station: Station | null = null
  index = -1
  state: 'idle' | 'loading' | 'playing' | 'paused' | 'silent' = 'idle'
  muted = false
  onChange: () => void = () => {}
  /** Called once per station, when its first song plays or it turns out to have none. */
  onStation: (country: Country, source: Source) => void = () => {}
  /** Ids of all songs that have played. */
  readonly heard = new Set<number>()
  private source: Source | null = null
  private audio = new Audio()
  private cache = new Map<string, { at: number; load: ReturnType<typeof find> }>()
  private ctx: AudioContext | null = null
  private wanted = ''
  private failures = 0
  /** Set while the menu is open; `resume` remembers whether music should come back afterwards. */
  private held = false
  private resume = false
  private fade = 0
  private hiss: AudioBuffer | null = null
  private rush: ReturnType<Radio['noise']> | null = null

  constructor() {
    this.audio.preload = 'auto'
    this.audio.addEventListener('ended', () => this.step(1))
    this.audio.addEventListener('playing', () => { this.failures = 0; this.set('playing'); this.settle() })
    this.audio.addEventListener('error', () => this.skipBroken())
  }

  get song() { return this.station?.songs[this.index] ?? null }
  get progress() { return this.audio.duration ? this.audio.currentTime / this.audio.duration : 0 }

  private settle() {
    if (this.song && this.state === 'playing') this.heard.add(this.song.id)
    if (this.source && this.station) this.onStation(this.station.country, this.state === 'silent' ? 'silent' : this.source)
    this.source = null
  }

  /** Call from a user gesture, browsers block sound before that. */
  unlock() { this.ctx ??= new AudioContext(); void this.ctx.resume() }

  prepare(country: Country) {
    const hit = this.cache.get(country.c_id)
    if (hit && Date.now() - hit.at < FRESH) return hit.load
    const load = find(country)
    this.cache.set(country.c_id, { at: Date.now(), load })
    load.catch(() => this.cache.delete(country.c_id))
    return load
  }

  async tune(country: Country) {
    this.wanted = country.c_id
    this.source = null
    this.set('loading')
    this.fadeTo(0, 350)
    this.static()
    try {
      const { playlist, link, songs, source } = await this.prepare(country)
      if (this.wanted !== country.c_id) return
      this.station = { country, playlist, link, songs: songs.slice(0, LIST_SIZE), spare: songs.slice(LIST_SIZE) }
      this.source = source
      this.failures = 0
      this.play(0)
    } catch (e) {
      console.warn(e)
      if (this.wanted !== country.c_id) return
      this.audio.pause()
      this.station = null
      this.index = -1
      this.set('silent')
      this.onStation(country, 'silent')
    }
  }

  play(index: number) {
    const song = this.station?.songs[index]
    if (!song) return
    this.index = index
    this.set('loading')
    this.audio.src = song.preview
    this.audio.volume = 0
    if (this.held) { this.resume = true; return this.set('paused') }
    this.audio.play().then(() => this.fadeTo(1, 1400), (e: DOMException) => {
      if (e.name === 'NotAllowedError') this.set('paused') // waiting for a tap
    })
  }

  toggle() {
    if (!this.song) return
    if (this.state === 'playing' || this.state === 'loading') { this.audio.pause(); this.set('paused') }
    else void this.audio.play().then(() => this.fadeTo(1, 300), () => this.play(this.index))
  }

  hold() {
    this.resume = this.state === 'playing' || this.state === 'loading'
    this.held = true
    this.audio.pause()
    if (this.song && this.resume) this.set('paused')
  }

  release() {
    this.held = false
    if (this.resume && this.song && this.state === 'paused') this.toggle()
  }

  step(by: number) {
    const n = this.station?.songs.length ?? 0
    if (n) this.play((this.index + by + n) % n)
  }

  mute() { this.muted = this.audio.muted = !this.muted; this.onChange() }

  private set(state: Radio['state']) { this.state = state; this.onChange() }

  private skipBroken() {
    if (!this.station || this.index < 0 || this.state === 'idle') return
    const { songs, spare } = this.station
    songs.splice(this.index, 1)
    if (spare.length) songs.push(spare.shift()!)
    if (++this.failures > 5 || !songs.length) { this.set('silent'); this.settle(); return }
    this.play(this.index % songs.length)
  }

  private fadeTo(target: number, ms: number) {
    cancelAnimationFrame(this.fade)
    const from = this.audio.volume, start = performance.now()
    const tick = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / ms))
      this.audio.volume = from + (target - from) * t
      if (t < 1) this.fade = requestAnimationFrame(tick)
    }
    this.fade = requestAnimationFrame(tick)
  }

  // --- sound effects, all synthesised from one second of noise --------------------------------

  private noise(loop: boolean) {
    const ctx = this.ctx!
    if (!this.hiss) {
      this.hiss = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
      const d = this.hiss.getChannelData(0)
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
    }
    const source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain()
    source.buffer = this.hiss
    source.loop = loop
    filter.type = 'bandpass'
    gain.gain.value = 0
    source.connect(filter).connect(gain).connect(ctx.destination)
    return { source, filter, gain: gain.gain, t: ctx.currentTime }
  }

  /** A short sweep of radio static between stations. */
  private static() {
    if (!this.ctx || this.muted) return
    const { source, filter, gain, t } = this.noise(false)
    filter.Q.value = 1.4
    filter.frequency.setValueAtTime(700, t)
    filter.frequency.exponentialRampToValueAtTime(4200, t + 0.35)
    filter.frequency.exponentialRampToValueAtTime(1500, t + 0.75)
    gain.setValueAtTime(0.0001, t)
    gain.exponentialRampToValueAtTime(0.05, t + 0.08)
    gain.exponentialRampToValueAtTime(0.0001, t + 0.75)
    source.start(t)
    source.stop(t + 0.8)
  }

  /** Turbo ignition: a low thump under a rising whoosh. */
  ignite() {
    const ctx = this.ctx
    if (!ctx || this.muted) return
    const { source, filter, gain, t } = this.noise(false)
    filter.Q.value = 0.7
    filter.frequency.setValueAtTime(180, t)
    filter.frequency.exponentialRampToValueAtTime(1900, t + 0.28)
    filter.frequency.exponentialRampToValueAtTime(420, t + 0.9)
    gain.setValueAtTime(0.0001, t)
    gain.exponentialRampToValueAtTime(0.3, t + 0.07)
    gain.exponentialRampToValueAtTime(0.0001, t + 0.9)
    source.start(t)
    source.stop(t + 0.95)
    const thump = ctx.createOscillator(), level = ctx.createGain()
    thump.frequency.setValueAtTime(130, t)
    thump.frequency.exponentialRampToValueAtTime(38, t + 0.32)
    level.gain.setValueAtTime(0.4, t)
    level.gain.exponentialRampToValueAtTime(0.0001, t + 0.4)
    thump.connect(level).connect(ctx.destination)
    thump.start(t)
    thump.stop(t + 0.42)
  }

  /** Rushing air while the turbo is held, 0 to 1. */
  wind(amount: number) {
    if (!this.ctx) return
    if (!this.rush) {
      if (amount < 0.02) return
      this.rush = this.noise(true)
      this.rush.filter.Q.value = 0.5
      this.rush.source.start()
    }
    const t = this.ctx.currentTime
    this.rush.gain.setTargetAtTime(this.muted ? 0 : amount * 0.05, t, 0.08)
    this.rush.filter.frequency.setTargetAtTime(260 + amount * 520, t, 0.1)
  }
}
