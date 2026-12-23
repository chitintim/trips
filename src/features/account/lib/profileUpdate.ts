/** The `users` columns the profile sheet saves. `photoUrl` = the just-uploaded photo, when one was picked. */
import type { AvatarData, UserUpdate } from '../../../types'

export interface ProfileForm {
  firstName: string
  lastName: string
  /** Left out by a form that has no e-mail switch: the stored setting stays. */
  emailNotificationsEnabled?: boolean
  avatarTab: 'photo' | 'icons' | 'emoji'
  iconChoice: { icon: string; bgColor: string }
  avatarData: AvatarData
  photoUrl: string | null
}

export function buildProfileUpdate(f: ProfileForm): UserUpdate {
  const update: UserUpdate = {
    first_name: f.firstName,
    last_name: f.lastName,
    full_name: `${f.firstName} ${f.lastName}`,
    ...(f.emailNotificationsEnabled === undefined ? {} : { email_notifications_enabled: f.emailNotificationsEnabled }),
  }
  if (f.photoUrl !== null) {
    // Photo keeps whatever avatar_data was already there as a fallback (saving a photo keeps avatar_data).
    update.avatar_url = f.photoUrl
  } else if (f.avatarTab === 'icons') {
    update.avatar_data = { type: 'icon', icon: f.iconChoice.icon, bgColor: f.iconChoice.bgColor } as unknown as UserUpdate['avatar_data']
    update.avatar_url = null // icon/emoji saves clear avatar_url
  } else if (f.avatarTab === 'emoji') {
    update.avatar_data = f.avatarData as unknown as UserUpdate['avatar_data']
    update.avatar_url = null
  }
  return update
}
