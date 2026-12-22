import path from 'node:path'

export const OUT = path.resolve(process.env.DESIGN_OUT ?? 'test-results/design')
export const SHOTS = path.join(OUT, 'shots')
export const MEASUREMENTS = path.join(OUT, 'measurements')
