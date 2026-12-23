import { CSSProperties, HTMLAttributes, ImgHTMLAttributes, forwardRef, useState } from 'react'
import type { AvatarData } from '../../../types'
import { resolveAvatar } from './resolveAvatar'
import { Icon as Glyph } from '../Icon'
import { ICON_REGISTRY } from './icons/travelIcons'

// ============================================================================
// TYPES
// ============================================================================

export type { AvatarData }

export interface AvatarProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  /**
   * Image source URL. Takes priority over `avatarUrl` when both are given
   * (this is the generic "any image" prop; `avatarUrl` is the avatar-system
   * specific one -- see `resolveAvatar`'s resolution order).
   */
  src?: string

  /**
   * Fallback text (usually initials) if image fails to load
   */
  fallback?: string

  /**
   * users.avatar_url (avatar system v2 "upload" type) -- highest-priority
   * resolved avatar source after `src`. Prefer this over `src` for
   * user-avatar call sites; `src` remains for non-user images.
   */
  avatarUrl?: string | null

  /**
   * Resolvable avatar_data: either the v2 icon shape
   * (`{type:'icon', icon, bgColor}`) or the legacy emoji shape
   * (`{emoji, accessory, bgColor}`). Also accepts the raw user row shape
   * (`{avatar_url, avatar_data}`) for callers that have the whole user
   * object handy -- see `resolveAvatar`.
   */
  avatarData?: AvatarData | Partial<AvatarData> | unknown | null

  /**
   * Alt text for the image
   */
  alt?: string

  /**
   * Size of the avatar
   */
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl'

  /**
   * Shape of the avatar
   */
  shape?: 'circle' | 'square'
}

// ============================================================================
// COMPONENT
// ============================================================================

// The five text sizes only: the emoji or letter grows with its disc.
const sizeStyles = {
  xs: 'w-6 h-6 text-label',
  sm: 'w-8 h-8 text-body',
  md: 'w-10 h-10 text-heading',
  lg: 'w-12 h-12 text-heading',
  xl: 'w-16 h-16 text-title !font-bold',
  '2xl': 'w-20 h-20 text-title !font-bold',
}

const initial = (name: string) => name.charAt(0).toLocaleUpperCase('en-GB') || '?'

/** The name a person's row carries, if it is one. */
function nameOnRow(row: unknown): string {
  const r = (row ?? {}) as Record<string, unknown>
  for (const key of ['full_name', 'first_name', 'name']) {
    const value = r[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return ''
}

/** A person's own colour, softened into the surface, so that no disc shouts and dark ink reads on it in both themes. */
const softDisc = (colour: string) => ({ '--disc': colour }) as CSSProperties
const DISC = 'bg-[color-mix(in_srgb,var(--disc)_var(--disc-mix),var(--surface-raised))]'
const NO_COLOUR = 'bg-[var(--surface-sunken)]'

const shapeStyles = {
  circle: 'rounded-full',
  square: 'rounded-control',
}

export const Avatar = forwardRef<HTMLImageElement, AvatarProps>(
  (
    {
      src,
      fallback,
      avatarUrl,
      avatarData,
      alt = 'Avatar',
      size = 'md',
      shape = 'circle',
      className = '',
      ...props
    },
    ref
  ) => {
    const [imageError, setImageError] = useState(false)

    const baseStyles = `
      inline-flex
      items-center
      justify-center
      overflow-hidden
      text-[var(--text-primary)]
      font-semibold
      select-none
      shrink-0
    `

    // `alt=""`: the name is written beside it, so the picture is decoration and says nothing.
    const spoken = alt === '' ? { 'aria-hidden': true } : { role: 'img', 'aria-label': alt }

    const combinedClasses = `
      ${baseStyles}
      ${sizeStyles[size]}
      ${shapeStyles[shape]}
      ${className}
    `.trim().replace(/\s+/g, ' ')

    // Resolver order (UX_REDESIGN.md "Avatar system v2"): avatar_url ->
    // icon -> legacy emoji -> initials. `src` (generic image prop) wins
    // over the resolved avatar_url only when both are explicitly given.
    const resolved = resolveAvatar({ avatarUrl: src ? undefined : avatarUrl, avatarData })

    if (!src && resolved.kind === 'photo') {
      return (
        <div className={`${combinedClasses} ${NO_COLOUR}`}>
          {imageError ? (
            <span>{initial(fallback || alt)}</span>
          ) : (
            <img
              ref={ref}
              src={resolved.url}
              alt={alt}
              className="w-full h-full object-cover"
              onError={() => setImageError(true)}
              {...props}
            />
          )}
        </div>
      )
    }

    if (!src && resolved.kind === 'icon') {
      const Icon = ICON_REGISTRY[resolved.icon]
      return (
        <div
          className={`${combinedClasses} ${DISC}`}
          style={softDisc(resolved.bgColor)}
          {...spoken}
        >
          <Icon className="w-[60%] h-[60%]" />
        </div>
      )
    }

    if (!src && resolved.kind === 'emoji') {
      return (
        <div
          className={`${combinedClasses} ${DISC} flex-col`}
          style={softDisc(resolved.bgColor)}
          {...spoken}
        >
          {resolved.accessory && (
            <span className="leading-none -mb-1" style={{ fontSize: '0.6em' }} aria-hidden="true">
              {resolved.accessory}
            </span>
          )}
          <span>{resolved.emoji}</span>
        </div>
      )
    }

    const showFallback = !src || imageError

    return (
      <div className={`${combinedClasses} ${NO_COLOUR}`} aria-hidden={alt === '' || undefined}>
        {showFallback ? (
          <span>{initial(fallback || alt)}</span>
        ) : (
          <img
            ref={ref}
            src={src}
            alt={alt}
            className="w-full h-full object-cover"
            onError={() => setImageError(true)}
            {...props}
          />
        )}
      </div>
    )
  }
)

Avatar.displayName = 'Avatar'

// ============================================================================
// Convenience wrapper matching the raw inline markup used pre-v2
// (e.g. `(user.avatar_data as any)?.emoji`). Accepts the loosely-typed
// avatar_data straight from Supabase without callers needing to cast --
// AND (avatar system v2) the raw user row shape `{avatar_url, avatar_data}`
// so callers can pass the whole user object and get upload/icon/emoji/
// initials resolution for free. See `resolveAvatar` for the precise rules.
// ============================================================================

export interface UserAvatarProps extends HTMLAttributes<HTMLDivElement> {
  avatarData?: unknown
  size?: AvatarProps['size']
  alt?: string
}

export function UserAvatar({ avatarData, size = 'md', alt: givenAlt, className = '', ...props }: UserAvatarProps) {
  const alt = givenAlt ?? 'Avatar'
  // `alt=""`: the name is written beside it, so the picture is decoration and says nothing.
  const spoken = givenAlt === '' ? { 'aria-hidden': true } : { role: 'img', 'aria-label': alt }
  const resolved = resolveAvatar({ avatarData })
  const sizeAndShape = `${sizeStyles[size ?? 'md']} rounded-full flex shrink-0 ${className}`

  if (resolved.kind === 'photo') {
    return (
      <div className={`${sizeAndShape} items-center justify-center overflow-hidden ${NO_COLOUR}`} {...props}>
        <img src={resolved.url} alt={alt} className="w-full h-full object-cover" />
      </div>
    )
  }

  if (resolved.kind === 'icon') {
    const Icon = ICON_REGISTRY[resolved.icon]
    return (
      <div
        className={`${sizeAndShape} ${DISC} items-center justify-center text-[var(--text-primary)]`}
        style={softDisc(resolved.bgColor)}
        {...spoken}
        {...props}
      >
        <Icon className="w-[60%] h-[60%]" />
      </div>
    )
  }

  if (resolved.kind === 'emoji') {
    return (
      <div
        className={`${sizeAndShape} ${DISC} flex-col items-center justify-center font-semibold text-[var(--text-primary)]`}
        style={softDisc(resolved.bgColor)}
        {...spoken}
        {...props}
      >
        {resolved.accessory && (
          <span className="leading-none -mb-1" style={{ fontSize: '0.6em' }} aria-hidden="true">
            {resolved.accessory}
          </span>
        )}
        <span>{resolved.emoji}</span>
      </div>
    )
  }

  // No picture: the initial of the person's name, from their row, else from a real `alt` (never the default word). No name at all: a person.
  const name = nameOnRow(avatarData) || (givenAlt ?? '').trim()
  return (
    <div
      className={`${sizeAndShape} ${NO_COLOUR} items-center justify-center text-[var(--text-primary)] font-semibold select-none`}
      {...spoken}
      {...props}
    >
      {name ? <span>{initial(name)}</span> : <Glyph name="person" size={size === 'xs' || size === 'sm' ? 20 : 24} />}
    </div>
  )
}
