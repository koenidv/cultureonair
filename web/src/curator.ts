type Clip = 'idle' | 'talk' | 'wave'
const FRAMES: Record<Clip, number> = { idle: 48, talk: 24, wave: 36 }
const COLUMNS = 8, FPS = 24

/** Plays the clips rendered by tools/build_curator.py. All of them start and end in the same pose, so they chain seamlessly. */
export class Curator {
  private sheets = {} as Record<Clip, HTMLImageElement>
  private pen: CanvasRenderingContext2D
  private clip: Clip = 'idle'
  private frame = 0
  private drawn = ''
  private talking = 0
  private greet = false

  constructor(private canvas: HTMLCanvasElement, small: boolean) {
    this.pen = canvas.getContext('2d')!
    for (const clip of Object.keys(FRAMES) as Clip[]) {
      const image = (this.sheets[clip] = new Image())
      image.src = `./img/curator/${clip}${small ? '_s' : ''}.webp`
      image.decode().catch(() => {}) // decode ahead, the first hello should not stutter
    }
  }

  say(seconds: number, greet = false) {
    this.talking = seconds
    this.greet = greet
    this.clip = greet ? 'wave' : 'talk'
    this.frame = 0
  }

  update(dt: number) {
    this.talking -= dt
    this.frame += dt * FPS
    if (this.frame >= FRAMES[this.clip]) {
      this.frame %= FRAMES[this.clip]
      this.clip = this.greet && this.talking > 1 && this.clip !== 'wave' ? 'wave' : this.talking > 0.4 ? 'talk' : 'idle'
      if (this.clip !== 'wave') this.greet = false
    }
    const sheet = this.sheets[this.clip], i = Math.floor(this.frame), key = this.clip + i
    if (key === this.drawn || !sheet.complete || !sheet.naturalWidth) return
    this.drawn = key
    const size = sheet.naturalWidth / COLUMNS
    if (this.canvas.width !== size) this.canvas.width = this.canvas.height = size
    this.pen.clearRect(0, 0, size, size)
    this.pen.drawImage(sheet, (i % COLUMNS) * size, Math.floor(i / COLUMNS) * size, size, size, 0, 0, size, size)
  }
}
