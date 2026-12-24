import { isPartial, startFolders } from './folder'
import { OUT, TRIP_SET } from './out'

/** A full run starts from empty folders, so the set on disk is exactly what it made; a partial one, and a tile-set run, add their own files. */
export default function setup() {
  const partial = !!TRIP_SET || isPartial(process.argv, process.env)
  process.env.DESIGN_PARTIAL = partial ? '1' : ''
  startFolders(OUT, partial)
}
