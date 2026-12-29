import { useUserStore } from '@/store/user.js'
import { useAccountStore } from '@/store/account.js'
import { useEmailStore } from '@/store/email.js'
import { useFolderStore } from '@/store/folder.js'
import { useTagStore } from '@/store/tag.js'
import router from '@/router'
import { syncPermissionRoutes } from '@/perm/perm.js'

export function clearClientSession() {
    localStorage.removeItem('token')
    localStorage.removeItem('email')
    useUserStore().$reset()
    useAccountStore().$reset()
    const email = useEmailStore()
    email.clearDetails()
    email.$reset()
    useFolderStore().$reset()
    useTagStore().$reset()
    syncPermissionRoutes(router, [])
}
