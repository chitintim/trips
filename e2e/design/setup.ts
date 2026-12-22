import fs from 'node:fs'
import path from 'node:path'
import { MEASUREMENTS, OUT, SHOTS, TRIP_SET } from './out'

/** Starts from empty folders, so the set on disk is exactly what this run made. */
export default function setup() {
  // A tile-set run adds its own files and leaves the rest.
  if (!TRIP_SET) {
    // The last run's pictures are kept to compare with, under a name that says they are not the app as it is now.
    if (fs.existsSync(SHOTS) && fs.readdirSync(SHOTS).some((f) => f.endsWith('.png'))) {
      const before = path.join(OUT, 'BEFORE-do-not-judge')
      fs.rmSync(before, { recursive: true, force: true })
      fs.renameSync(SHOTS, before)
    }
    for (const dir of [SHOTS, MEASUREMENTS]) fs.rmSync(dir, { recursive: true, force: true })
  }
  fs.mkdirSync(path.join(SHOTS, '.index'), { recursive: true })
  for (const folder of ['320', 'dark', 'desktop']) fs.mkdirSync(path.join(MEASUREMENTS, folder), { recursive: true })
}
