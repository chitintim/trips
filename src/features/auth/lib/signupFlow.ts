/**
 * One sign-up, followed from its first request to its end (behaviour review 159 S1). A random mark goes to `invite-signup` with every request,
 * and the server writes it on the account ONLY while that account has never been confirmed. After the emailed code, an account carrying the mark
 * was new (or nobody's yet) when this sign-up began; one without it was already somebody's, and nothing typed here is saved over it.
 *
 * Kept on the device (the phone may kill the app between the two emails), for the one address, for a day.
 */

const KEY = 'trips:signup-flow'
const KEPT_MS = 24 * 3_600_000

export interface SignupFlow {
  token: string
  /** The server has answered that it writes the mark, so its absence means something. */
  recorded: boolean
}

interface Stored extends SignupFlow {
  email: string
  at: number
}

const address = (email: string) => email.trim().toLowerCase()

/** For a device that will not store anything: the page still follows the sign-up while it is open. */
let inMemory: Stored | null = null

function stored(): Stored | null {
  let found: Stored | null = inMemory
  try {
    const raw = localStorage.getItem(KEY)
    found = raw ? (JSON.parse(raw) as Stored) : null
  } catch {
    // Private mode or a damaged value: the copy in memory stands.
  }
  return found && typeof found.token === 'string' && Date.now() - found.at < KEPT_MS ? found : null
}

function keep(value: Stored | null): void {
  inMemory = value
  try {
    if (value) localStorage.setItem(KEY, JSON.stringify(value))
    else localStorage.removeItem(KEY)
  } catch {
    // Quota or private mode.
  }
}

export function readSignupFlow(email: string): SignupFlow | null {
  const found = stored()
  return found && found.email === address(email) ? { token: found.token, recorded: found.recorded === true } : null
}

/** The sign-up under way for this address, started now when there is none. */
export function signupFlow(email: string): SignupFlow {
  const found = readSignupFlow(email)
  if (found) return found
  const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
  keep({ email: address(email), token, recorded: false, at: Date.now() })
  return { token, recorded: false }
}

export function markSignupFlowRecorded(email: string): void {
  const found = stored()
  if (found && found.email === address(email)) keep({ ...found, recorded: true })
}

export function clearSignupFlow(): void {
  keep(null)
}
