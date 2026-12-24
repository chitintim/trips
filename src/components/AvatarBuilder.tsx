import { AvatarData, AVATAR_EMOJIS, AVATAR_ACCESSORIES, AVATAR_BG_COLORS } from '../types'

interface AvatarBuilderProps {
  value: AvatarData
  onChange: (data: AvatarData) => void
  disabled?: boolean
}

export function AvatarBuilder({ value, onChange, disabled }: AvatarBuilderProps) {
  return (
    <div className="space-y-4">
      {/* Preview */}
      <div className="flex justify-center">
        <div
          className="w-24 h-24 rounded-full flex items-center justify-center text-title relative transition-colors duration-200"
          style={{ backgroundColor: value.bgColor }}
        >
          <span className="relative">
            {value.emoji}
            {value.accessory && (
              <span className="absolute -top-2 left-1/2 -translate-x-1/2 text-heading">
                {value.accessory}
              </span>
            )}
          </span>
        </div>
      </div>

      {/* Base Emoji Selector */}
      <div>
        <label className="block text-meta font-semibold text-[var(--text-secondary)] mb-2">
          Face
        </label>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(44px,1fr))] gap-2">
          {AVATAR_EMOJIS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => onChange({ ...value, emoji })}
              disabled={disabled}
              aria-pressed={value.emoji === emoji}
              className={`
                h-12 w-full rounded-control text-title flex items-center justify-center border-2
                ${value.emoji === emoji ? 'border-[var(--action)] bg-[var(--action-soft)]' : 'border-[var(--border-default)]'}
                ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
              `}
            >
              {emoji}
            </button>
          ))}
        </div>
      </div>

      {/* Accessory Selector */}
      <div>
        <label className="block text-meta font-semibold text-[var(--text-secondary)] mb-2">
          Accessory (Optional)
        </label>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(max(3.5rem,calc((100%-1.5rem)/4)),1fr))] gap-2">
          {AVATAR_ACCESSORIES.map((accessory) => (
            <button
              key={accessory.label}
              type="button"
              onClick={() => onChange({ ...value, accessory: accessory.value })}
              disabled={disabled}
              aria-pressed={value.accessory === accessory.value}
              className={`
                min-h-11 min-w-0 p-2 rounded-control text-heading flex flex-col items-center justify-center gap-1 border-2
                ${value.accessory === accessory.value ? 'border-[var(--action)] bg-[var(--action-soft)]' : 'border-[var(--border-default)]'}
                ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
              `}
            >
              {accessory.emoji || '—'}
              <span className="break-words text-meta font-medium text-[var(--text-secondary)]">
                {accessory.label}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Background Color Selector */}
      <div>
        <label className="block text-meta font-semibold text-[var(--text-secondary)] mb-2">
          Background colour
        </label>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(max(3.5rem,calc((100%-1.5rem)/4)),1fr))] gap-2">
          {AVATAR_BG_COLORS.map((color) => (
            <button
              key={color.value}
              type="button"
              onClick={() => onChange({ ...value, bgColor: color.value })}
              disabled={disabled}
              aria-pressed={value.bgColor === color.value}
              className={`
                min-w-0 p-2 rounded-control flex flex-col items-center justify-center gap-1 border-2
                ${value.bgColor === color.value ? 'border-[var(--action)] bg-[var(--action-soft)]' : 'border-[var(--border-default)]'}
                ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
              `}
            >
              <div
                className="w-8 h-8 rounded-full"
                style={{ backgroundColor: color.preview }}
              />
              <span className="break-words text-meta font-medium text-[var(--text-secondary)]">
                {color.label}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
