import { Modal, SheetDone } from '../../../components/ui'

const SEEN = [
  'Your name, picture and email address',
  'Your reply, and the note with it',
  'Your travel',
  'Your answers to questions',
  'Your part of expenses',
]

/** Profile, "What others can see": a plain list. */
export function WhatOthersSee({ onClose }: { onClose: () => void }) {
  return (
    <Modal isOpen onClose={onClose} size="sm" title="What others can see">
      <div className="space-y-4 text-body text-[var(--text-primary)]">
        <div>
          <p className="font-semibold">People on your trips can see</p>
          <ul className="list-disc space-y-1 pl-6">
            {SEEN.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
        <div>
          <p className="font-semibold">They are not shown</p>
          <ul className="list-disc space-y-1 pl-6">
            <li>Your email settings</li>
            <li>Your chats with the assistant</li>
          </ul>
        </div>
        <p>How you'd like to be paid is shown to people who owe you. Others on a trip with you are able to read it.</p>
      </div>
      <SheetDone onDone={onClose} />
    </Modal>
  )
}
