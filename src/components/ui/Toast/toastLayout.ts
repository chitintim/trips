// Toasts sit at the bottom, above the tab bar and the home bar; bottom-right from sm: up. While a sheet is open its Save button is down there,
// so index.css (.toast-stack) moves them to the top.
export const TOAST_CONTAINER_CLASSES =
  'toast-stack fixed left-4 right-4 bottom-[calc(var(--nav-h)+env(safe-area-inset-bottom)+12px)] sm:left-auto sm:bottom-4 z-toast flex max-h-[30dvh] flex-col gap-2 overflow-y-auto sm:max-w-sm pointer-events-none'

export const TOAST_ANIMATION_CLASSES = 'animate-[fable-toast-in_0.2s_ease-out]'
