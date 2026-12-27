import * as THREE from 'three'
import data from './countries.json'
import type { Coord } from './world'

export type Country = { c_id: string; c_name: string; p_id: string; p_name: string; ocean?: boolean }
export const COUNTRIES = data as Country[]

/** Which country lies under a coordinate. Decodes the run-length map made by tools/build_planet.py. */
export class CountryMap {
  private cells: Uint8Array
  readonly width: number
  readonly height: number

  constructor(buffer: ArrayBuffer) {
    const [w, h] = new Uint16Array(buffer, 0, 2)
    const counts = new Uint16Array(buffer, 4, h)
    const total = counts.reduce((a, b) => a + b, 0)
    const starts = new Uint16Array(buffer, 4 + h * 2, total)
    const ids = new Uint8Array(buffer, 4 + h * 2 + total * 2, total)
    this.width = w
    this.height = h
    this.cells = new Uint8Array(w * h)
    let k = 0
    for (let y = 0; y < h; y++) {
      const row = (h - 1 - y) * w // store south-up to match texture coordinates
      for (let i = 0; i < counts[y]; i++, k++)
        this.cells.fill(ids[k], row + starts[k], row + (i + 1 < counts[y] ? starts[k + 1] : w))
    }
  }

  /** 1-based id, 0 when nothing is mapped there. */
  idAt({ lat, lon }: Coord) {
    const x = Math.min(this.width - 1, Math.floor(((lon + 180) / 360) * this.width))
    const y = Math.min(this.height - 1, Math.floor(((lat + 90) / 180) * this.height))
    return this.cells[y * this.width + x]
  }

  texture() {
    const t = new THREE.DataTexture(this.cells, this.width, this.height, THREE.RedIntegerFormat, THREE.UnsignedByteType)
    t.internalFormat = 'R8UI'
    t.unpackAlignment = 1
    t.needsUpdate = true
    return t
  }
}
