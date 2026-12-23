/** A ticket, voucher or PDF kept with a booking. Stub until P15. */
export interface BookingFile {
  /** Storage path, as saved in `bookings.document_url`. */
  path: string
  isPdf: boolean
}

export interface UseBookingFilesResult {
  /** False while files cannot be attached yet: draw no "Add a file". */
  available: boolean
  /** Uploads, then resolves the path to save with the booking as `document_url`. */
  upload: (file: File) => Promise<string>
  /** An address to show it from. The file is also kept on this phone once opened, so it opens again without signal. */
  open: (path: string) => Promise<string>
}

/** The file of a booking, or null: none, or an old `https://` link (which is shown as a link). */
export function bookingFileOf(booking: { document_url?: string | null }): BookingFile | null {
  const path = booking.document_url?.trim()
  return path && !/^https?:/i.test(path) ? { path, isPdf: /\.pdf$/i.test(path) } : null
}

const notYet = () => Promise.reject(new Error("This isn't switched on yet."))

export function useBookingFiles(_tripId: string | undefined): UseBookingFilesResult {
  return { available: false, upload: notYet, open: notYet }
}
