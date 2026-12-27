import { ElMessage, ElMessageBox } from 'element-plus'
import { tagAdd } from '@/request/tag.js'
import { useTagStore } from '@/store/tag.js'

export async function createTag(t) {
    const title = t('createTag')
    const placeholder = t('tagNamePlaceholder')
    try {
        const { value } = await ElMessageBox.prompt(placeholder, title, {
            confirmButtonText: title, cancelButtonText: t('cancel'),
            inputPattern: /\S+/, inputErrorMessage: placeholder
        })
        await tagAdd(value.trim(), '#409EFF')
        await useTagStore().refreshTags()
        ElMessage.success(t('tagCreated'))
    } catch {}
}
