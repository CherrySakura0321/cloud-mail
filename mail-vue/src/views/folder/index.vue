<template>
  <div class="folder-manage">
    <div class="manage-header">
      <span class="title">{{$t('folderManage')}}</span>
      <el-button v-if="hasPerm('folder:add')" type="primary" size="small" @click="uiStore.openFolderEditor()">
        <Icon icon="mdi:plus" width="16" height="16" />
        {{$t('createFolder')}}
      </el-button>
    </div>
    <el-scrollbar class="scroll">
      <div class="folder-list">
        <div v-for="(item, index) in folderStore.folders" :key="item.folderId" class="folder-item">
          <Icon :icon="item.icon || 'mdi:folder-outline'" width="20" height="20" />
          <span class="folder-name">{{item.name}}</span>
          <div class="folder-actions">
            <button type="button" :disabled="!index || saving" :aria-label="$t('moveUp')" @click="sort(item, 'up')">
              <Icon icon="ion:chevron-up" width="17" height="17" />
            </button>
            <button type="button" :disabled="index === folderStore.folders.length - 1 || saving"
                    :aria-label="$t('moveDown')" @click="sort(item, 'down')">
              <Icon icon="ion:chevron-down" width="17" height="17" />
            </button>
            <Icon icon="mdi:pencil-outline" width="16" height="16" @click="uiStore.openFolderEditor(item)" />
            <Icon icon="mdi:delete-outline" width="16" height="16" @click="handleDelete(item)" />
          </div>
        </div>
        <div v-if="folderStore.folders.length === 0" class="empty-tip">
          {{$t('noMessagesFound')}}
        </div>
      </div>
    </el-scrollbar>

  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import { Icon } from '@iconify/vue'
import { useFolderStore } from '@/store/folder.js'
import { folderDelete, folderSort } from '@/request/folder.js'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useI18n } from 'vue-i18n'
import { hasPerm } from '@/perm/perm.js'
import { useUiStore } from '@/store/ui.js'

const { t } = useI18n()
const folderStore = useFolderStore()
const uiStore = useUiStore()
const saving = ref(false)

onMounted(() => {
  if (!folderStore.loaded) void folderStore.refreshFolders().catch(() => {})
})

async function sort(item, direction) {
  if (saving.value) return
  saving.value = true
  try {
    await folderSort(item.folderId, direction)
    await folderStore.refreshFolders()
  } catch {} finally {
    saving.value = false
  }
}

async function handleDelete(item) {
  try {
    await ElMessageBox.confirm(t('confirmDeleteFolder', { name: item.name }), t('warning'), { type: 'warning' })
    await folderDelete(item.folderId)
    ElMessage.success(t('folderDeleted'))
    await folderStore.refreshFolders()
  } catch {}
}
</script>

<style scoped>
.folder-manage {
  padding: 20px;
}
.manage-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16px;
}
.manage-header .title {
  font-size: 18px;
  font-weight: bold;
}
.folder-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.folder-item {
  display: flex;
  align-items: center;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--el-bg-color);
  border: 1px solid var(--el-border-color-light);
  gap: 10px;
}
.folder-name {
  flex: 1;
  font-size: 14px;
}
.folder-actions {
  display: flex;
  gap: 8px;
  opacity: 0;
  transition: opacity 0.2s;
}
.folder-item:hover .folder-actions {
  opacity: 1;
}
.folder-actions button {
  padding: 0;
  color: inherit;
  background: transparent;
  border: 0;
  cursor: pointer;
}
.folder-actions button:disabled {
  cursor: default;
  opacity: 0.45;
}
.folder-actions .icon {
  cursor: pointer;
  color: var(--el-text-color-secondary);
}
.folder-actions .icon:hover {
  color: var(--el-color-primary);
}
.empty-tip {
  text-align: center;
  color: var(--el-text-color-secondary);
  padding: 40px 0;
}
</style>
