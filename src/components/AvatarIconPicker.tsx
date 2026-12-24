import { AVATAR_BG_COLORS } from '../types'
import { Avatar, ICON_REGISTRY, AVATAR_ICON_NAMES, type AvatarIconName } from './ui/Avatar'

interface AvatarIconPickerProps {
  icon: AvatarIconName
  bgColor: string
  onChange: (next: { icon: AvatarIconName; bgColor: string }) => void
  disabled?: boolean
}

/**
 * Avatar system v2 "Icons" tab (UX_REDESIGN.md "Avatar system v2" (b)/(d)):
 * grid of the ~28 travel-themed SVG icons x the existing curated background
 * color palette (reusing AVATAR_BG_COLORS from the legacy emoji builder so
 * the two tabs share one set of "on-brand" colors).
 */
export function AvatarIconPicker({ icon, bgColor, onChange, disabled }: AvatarIconPickerProps) {
  return (
    <div className="space-y-4">
      {/* Preview */}
      <div className="flex justify-center">
        <Avatar size="2xl" alt="Preview" avatarData={{ type: 'icon', icon, bgColor }} />
      </div>

      {/* Icon grid */}
      <div>
        <label className="block text-meta font-semibold text-[var(--text-secondary)] mb-2">Icon</label>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(44px,1fr))] gap-2 max-h-56 overflow-y-auto">
          {AVATAR_ICON_NAMES.map((name) => {
            const Icon = ICON_REGISTRY[name]
            const isSelected = name === icon
            return (
              <button
                key={name}
                type="button"
                onClick={() => onChange({ icon: name, bgColor })}
                disabled={disabled}
                title={name.replace(/-/g, ' ')}
                aria-label={name.replace(/-/g, ' ')}
                aria-pressed={isSelected}
                className={`
                  h-12 w-full rounded-control flex items-center justify-center border-2
                  ${isSelected ? 'border-[var(--action)] bg-[var(--action-soft)]' : 'border-transparent bg-[var(--surface-sunken)]'}
                  ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
                `}
              >
                <Icon className="w-6 h-6 text-[var(--text-primary)]" />
              </button>
            )
          })}
        </div>
      </div>

      {/* Background color */}
      <div>
        <label className="block text-meta font-semibold text-[var(--text-secondary)] mb-2">Background colour</label>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(max(3.5rem,calc((100%-1.5rem)/4)),1fr))] gap-2">
          {AVATAR_BG_COLORS.map((color) => (
            <button
              key={color.value}
              type="button"
              onClick={() => onChange({ icon, bgColor: color.value })}
              disabled={disabled}
              aria-label={color.label}
              aria-pressed={bgColor === color.value}
              className={`
                min-w-0 p-2 rounded-control flex flex-col items-center justify-center gap-1 border-2
                ${bgColor === color.value ? 'border-[var(--action)] bg-[var(--action-soft)]' : 'border-transparent'}
                ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
              `}
            >
              <div className="w-8 h-8 rounded-full" style={{ backgroundColor: color.preview }} />
              <span className="break-words text-meta font-medium text-[var(--text-secondary)]">{color.label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
