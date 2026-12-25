// Toasts sit at the bottom, above the tab bar and the home bar; bottom-right from sm: up. While a sheet is open its Save button is down there,
// so index.css (.toast-stack) moves them to the top. From sm: the stack has a width of its own: a toast is a size container (its words move under the
// icon where there is little room), and a container has no width of its own for the stack to shrink to.
export const TOAST_CONTAINER_CLASSES =
  'toast-stack fixed left-4 right-4 bottom-[calc(var(--nav-h)+env(safe-area-inset-bottom)+12px)] sm:left-auto sm:w-96 sm:bottom-4 z-toast flex max-h-[30dvh] flex-col gap-2 overflow-y-auto sm:max-w-sm pointer-events-none'

export const TOAST_ANIMATION_CLASSES = 'animate-[fable-toast-in_0.2s_ease-out]'
