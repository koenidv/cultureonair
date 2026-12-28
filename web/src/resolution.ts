/** The most pixels worth drawing. Anti-aliasing takes care of the edges, so more than this is hardly visible. */
const PIXELS = { small: 1.1e6, large: 4e6 }
const SMOOTH = 1 / 55, STEPS = [1, 0.85, 0.72, 0.6, 0.5]

/** Finds the highest resolution that still runs smoothly on this device. */
export class Resolution {
  private step = 0
  private wait = 20 // calm windows of 30 frames before trying a step up
  private raised = false
  private time = 0
  private frames = 0
  private calm = 0
  private before = 0

  constructor(private small: boolean) {}

  get ratio() {
    const most = Math.sqrt(PIXELS[this.small ? 'small' : 'large'] / (innerWidth * innerHeight))
    return Math.min(devicePixelRatio, 2, most) * STEPS[this.step]
  }

  /** Share of the full resolution in use, 1 when the device keeps up. */
  get scale() { return STEPS[this.step] }

  /** Call once per frame, returns true when the resolution should change. */
  watch(seconds: number) {
    if (seconds > 0.25) { this.time = this.frames = 0; return false } // tab was hidden
    this.time += seconds
    if (++this.frames < 30) return false
    const mean = this.time / this.frames
    this.time = this.frames = 0

    if (this.before) { // judge the last step down
      const helped = mean < this.before * 0.93
      this.before = 0
      // Fewer pixels did not help: the browser caps the frame rate or the CPU is busy. Take them back and stay there.
      if (!helped) { this.step--; this.calm = -Infinity; return true }
    }
    if (mean > SMOOTH) {
      const stuck = this.calm === -Infinity
      this.calm = stuck ? -Infinity : 0
      if (stuck || this.step === STEPS.length - 1) return false
      this.before = mean
      this.step++
      if (this.raised) this.wait *= 4 // the last step up was too much
      this.raised = false
      return true
    }
    // After a calm while, try one step up. If that turns out too slow, wait longer before the next attempt.
    if (this.step > 0 && ++this.calm > this.wait) {
      this.calm = 0
      this.step--
      this.raised = true
      return true
    }
    return false
  }
}
