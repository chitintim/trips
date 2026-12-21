// Keyboard and length defaults for the shared Input, kept free of React so
// they can be unit-tested. Anything the caller passes explicitly wins.

import type { InputHTMLAttributes } from 'react'

type Attrs = InputHTMLAttributes<HTMLInputElement>

export interface InputHintProps {
  type?: string
  step?: string | number
  inputMode?: Attrs['inputMode']
  enterKeyHint?: Attrs['enterKeyHint']
  maxLength?: number
}

/** Longest text a plain field accepts unless the caller says otherwise. */
export const DEFAULT_MAX_LENGTH = 200
const EMAIL_MAX_LENGTH = 254
const URL_MAX_LENGTH = 2048

/** Types for which the browser honours maxLength. */
const LENGTH_TYPES = new Set(['text', 'search', 'tel', 'url', 'email', 'password'])

export function defaultMaxLength(type: string | undefined): number | undefined {
  const t = type ?? 'text'
  if (!LENGTH_TYPES.has(t)) return undefined
  if (t === 'email') return EMAIL_MAX_LENGTH
  if (t === 'url') return URL_MAX_LENGTH
  return DEFAULT_MAX_LENGTH
}

type InputMode = 'text' | 'tel' | 'email' | 'url' | 'search' | 'numeric' | 'decimal'

export function defaultInputMode(type: string | undefined, step?: string | number): InputMode | undefined {
  switch (type) {
    case 'tel':
      return 'tel'
    case 'email':
      return 'email'
    case 'url':
      return 'url'
    case 'search':
      return 'search'
    case 'number': {
      const s = step === undefined ? '1' : String(step)
      return s === 'any' || s.includes('.') ? 'decimal' : 'numeric'
    }
    default:
      return undefined
  }
}

export function defaultEnterKeyHint(type: string | undefined): 'search' | undefined {
  return type === 'search' ? 'search' : undefined
}

/** The attributes to put on the <input> before the caller's own props. */
export function inputHints(props: InputHintProps) {
  return {
    maxLength: props.maxLength ?? defaultMaxLength(props.type),
    inputMode: props.inputMode ?? defaultInputMode(props.type, props.step),
    enterKeyHint: props.enterKeyHint ?? defaultEnterKeyHint(props.type),
  }
}
