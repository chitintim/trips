import fs from 'node:fs'
import path from 'node:path'
import { MEASUREMENTS, SHOTS } from './out'

/** Starts from empty folders, so the set on disk is exactly what this run made. */
export default function setup() {
  for (const dir of [SHOTS, MEASUREMENTS]) fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(path.join(SHOTS, '.index'), { recursive: true })
  for (const folder of ['320', 'dark', 'desktop']) fs.mkdirSync(path.join(MEASUREMENTS, folder), { recursive: true })
}
