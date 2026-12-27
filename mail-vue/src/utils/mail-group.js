import { ElMessage, ElMessageBox } from 'element-plus'
import { folderAdd } from '@/request/folder.js'
import { tagAdd } from '@/request/tag.js'
import { useFolderStore } from '@/store/folder.js'
import { useTagStore } from '@/store/tag.js'

export async function createMailGroup(kind, t) {
    const folder = kind === 'folder'
    const title = t(folder ? 'createFolder' : 'createTag')
    const placeholder = t(folder ? 'folderNamePlaceholder' : 'tagNamePlaceholder')
    try {
        const { value } = await ElMessageBox.prompt(placeholder, title, {
            confirmButtonText: title, cancelButtonText: t('cancel'),
            inputPattern: /\S+/, inputErrorMessage: placeholder
        })
        if (folder) {
            await folderAdd(value.trim(), '')
            await useFolderStore().refreshFolders()
        } else {
            await tagAdd(value.trim(), '#409EFF')
            await useTagStore().refreshTags()
        }
        ElMessage.success(t(folder ? 'folderCreated' : 'tagCreated'))
    } catch {}
}
