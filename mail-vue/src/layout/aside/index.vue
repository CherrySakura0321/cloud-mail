<template>
  <el-scrollbar class="scroll">
    <div>
      <div class="title" :class="{ 'title-display': titleUsesDisplayFont }">
        <img class="logo" :src="logoUrl" alt="" />
        <div>{{settingStore.settings.title}}</div>
      </div>
      <button v-perm="'email:send'" class="compose-bar" type="button" @click="openCompose">
        <Icon icon="hugeicons:quill-write-01" width="22" height="22" />
        <span>{{ $t('compose') }}</span>
      </button>
      <el-menu :collapse="false" text-color="#fff" active-text-color="#fff" style="margin-top: 6px">
        <el-menu-item @click="router.push({name: 'email'})" index="email"
                      :class="route.meta.name === 'email' ? 'choose-item' : ''">
          <Icon icon="hugeicons:mailbox-01" width="20" height="20" />
          <span class="menu-name" style="margin-left: 16px">{{$t('inbox')}}</span>
        </el-menu-item>
        <el-menu-item @click="router.push({name: 'send'})" index="send"
                      :class="route.meta.name === 'send' ? 'choose-item' : ''">
          <Icon icon="cil:send" width="20" height="20" />
          <span class="menu-name" style="margin-left: 16px">{{$t('sent')}}</span>
        </el-menu-item>
        <el-menu-item @click="router.push({name: 'draft'})" index="draft" v-perm="'email:send'"
                      :class="route.meta.name === 'draft' ? 'choose-item' : ''">
          <Icon icon="ep:document" width="19" height="19" />
          <span class="menu-name" style="margin-left: 17px">{{$t('drafts')}}</span>
        </el-menu-item>
        <el-menu-item @click="router.push({name: 'star'})" index="star"
                      :class="route.meta.name === 'star' ? 'choose-item' : ''">
          <Icon icon="solar:star-line-duotone" width="20" height="20" />
          <span class="menu-name" style="margin-left: 16px">{{$t('starred')}}</span>
        </el-menu-item>

        <el-menu-item @click="router.push({name: 'trash'})" index="trash"
                      :class="['trash'].includes(route.meta.name) || route.params.mailbox === 'trash' ? 'choose-item' : ''">
          <Icon icon="uiw:delete" width="17" height="17" />
          <span class="menu-name" style="margin-left: 19px">{{$t('trash')}}</span>
        </el-menu-item>

        <!-- Folders section -->
        <div class="section-header">
          <button type="button" class="section-title manage-link" @click="router.push({name: 'folder-manage'})">{{$t('folders')}}</button>
          <button class="section-action" type="button" :aria-expanded="foldersOpen" :aria-label="t('folders')" @click="foldersOpen = !foldersOpen">
            <Icon :icon="foldersOpen ? 'ion:chevron-up' : 'ion:chevron-down'" width="16" height="16" />
          </button>
          <button v-if="hasPerm('folder:add')" class="section-action" type="button" :aria-label="t('createFolder')"
                  @click="uiStore.openFolderEditor()">
            <Icon icon="mdi:plus" width="16" height="16" />
          </button>
        </div>
        <el-menu-item v-for="(f, index) in foldersOpen ? folderStore.folders : []" :key="'folder-'+f.folderId"
                      @click="router.push(folderStore.folders.filter(item => item.name === f.name).length === 1 ? folderRoute(f.name) : {name: 'email-folder', params: {folderId: f.folderId}})"
                      :class="currentFolder?.folderId === f.folderId ? 'choose-item' : ''">
          <Icon :icon="f.icon || 'mdi:folder-outline'" width="20" height="20" />
          <span class="menu-name" style="margin-left: 21px">{{f.name}}</span>
          <el-dropdown trigger="click" @command="folderCommand(f, $event)">
            <button class="section-action" type="button" :aria-label="t('folderActions', {name: f.name})" @click.stop>
              <Icon icon="ion:ellipsis-horizontal" width="18" height="18" />
            </button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="edit">{{t('editFolder')}}</el-dropdown-item>
                <el-dropdown-item command="up" :disabled="index === 0">{{t('moveUp')}}</el-dropdown-item>
                <el-dropdown-item command="down" :disabled="index === folderStore.folders.length - 1">{{t('moveDown')}}</el-dropdown-item>
                <el-dropdown-item command="delete" divided>{{t('delete')}}</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </el-menu-item>

        <!-- Tags section -->
        <div class="section-header">
          <button type="button" class="section-title manage-link" @click="router.push({name: 'tag-manage'})">{{$t('tags')}}</button>
          <Icon class="section-add-icon" icon="mdi:plus" width="16" height="16" @click="openAddTag" />
        </div>
        <el-menu-item v-for="tg in tagStore.tags" :key="'tag-'+tg.tagId"
                      @click="router.push({name: 'email-tag', params: {tagId: tg.tagId}})"
                      :class="route.params.tagId == tg.tagId ? 'choose-item' : ''">
          <span class="tag-dot" :style="{background: tg.color}"></span>
          <span class="menu-name" style="margin-left: 17px">{{tg.name}}</span>
          <Icon class="item-delete-icon" icon="mdi:close" width="14" height="14" @click.stop="handleDeleteTag(tg)" />
        </el-menu-item>

        <el-menu-item @click="router.push({name: 'analysis'})" index="analysis"
                      :class="route.meta.name === 'analysis' ? 'choose-item' : ''">
          <Icon icon="fluent:data-pie-20-regular" width="20" height="20" />
          <span class="menu-name" style="margin-left: 21px">{{$t('analytics')}}</span>
        </el-menu-item>
        <el-menu-item @click="router.push({name: 'setting'})" index="setting"
                      :class="route.meta.name === 'setting' ? 'choose-item' : ''">
          <Icon icon="fluent:settings-48-regular" width="20" height="20" />
          <span class="menu-name" style="margin-left: 16px">{{$t('settings')}}</span>
        </el-menu-item>
        <div class="manage-title" v-perm="['all-email:query','user:query','role:query','setting:query','reg-key:query']">
          <div>{{$t('manage')}}</div>
        </div>
        <el-menu-item @click="router.push({name: 'user'})" index="setting" v-perm="'user:query'"
                      :class="route.meta.name === 'user' ? 'choose-item' : ''">
          <Icon icon="si:user-alt-2-line" width="20" height="20" />
          <span class="menu-name" style="margin-left: 16px">{{$t('allUsers')}}</span>
        </el-menu-item>
        <el-menu-item @click="router.push({name: 'all-email'})" index="all-email" v-perm="'all-email:query'"
                      :class="route.meta.name === 'all-email' ? 'choose-item' : ''">
          <Icon icon="fluent:mail-list-28-regular" width="22" height="22" />
          <span class="menu-name" style="margin-left: 15px">{{$t('allMail')}}</span>
        </el-menu-item>
        <el-menu-item @click="router.push({name: 'role'})" index="setting" v-perm="'role:query'"
                      :class="route.meta.name === 'role' ? 'choose-item' : ''">
          <Icon icon="fluent:lock-closed-16-regular" width="22" height="22" />
          <span class="menu-name" style="margin-left: 15px">{{$t('permissions')}}</span>
        </el-menu-item>
        <el-menu-item @click="router.push({name: 'reg-key'})" index="reg-key" v-perm="'reg-key:query'"
                      :class="route.meta.name === 'reg-key' ? 'choose-item' : ''">
          <Icon icon="fluent:fingerprint-20-filled" width="22" height="22" />
          <span class="menu-name" style="margin-left: 15px">{{$t('inviteCode')}}</span>
        </el-menu-item>
        <el-menu-item @click="router.push({name: 'sys-setting'})" index="sys-setting" v-perm="'setting:query'"
                      :class="route.meta.name === 'sys-setting' ? 'choose-item' : ''">
          <Icon icon="eos-icons:system-ok-outlined" width="18" height="18" style="margin-left: 2px" />
          <span class="menu-name" style="margin-left: 17px">{{$t('SystemSettings')}}</span>
        </el-menu-item>
      </el-menu>
    </div>
  </el-scrollbar>
  <el-dialog v-model="editor.open" :title="t(editor.id ? 'editFolder' : 'createFolder')" width="400" append-to-body
             :close-on-click-modal="!busy" :close-on-press-escape="!busy" :show-close="!busy">
    <el-form @submit.prevent="saveFolder">
      <el-form-item :label="t('folderName')">
        <el-input v-model="editor.name" :placeholder="t('folderNamePlaceholder')" :readonly="busy" />
      </el-form-item>
      <el-form-item :label="t('folderIcon')">
        <el-input v-model="editor.icon" placeholder="mdi:folder-outline" maxlength="100" :readonly="busy" />
      </el-form-item>
      <el-button type="primary" native-type="submit" :loading="busy">{{t('confirm')}}</el-button>
    </el-form>
  </el-dialog>
</template>

<script setup>
import router from "@/router/index.js";
import {computed, ref, watch} from 'vue';
import { useRoute } from "vue-router";
import {Icon} from "@iconify/vue";
import {useSettingStore} from "@/store/setting.js";
import {useFolderStore} from "@/store/folder.js";
import {useTagStore} from "@/store/tag.js";
import {folderAdd, folderDelete, folderSort, folderUpdate} from "@/request/folder.js";
import {tagDelete} from "@/request/tag.js";
import {ElMessage, ElMessageBox} from 'element-plus';
import {useI18n} from "vue-i18n";
import {onMounted} from "vue";
import {useUiStore} from "@/store/ui.js";
import {callWriter} from "@/utils/writer-utils.js";
import { hasPerm } from '@/perm/perm.js';
import { folderRoute, useCurrentFolder } from '@/composables/useCurrentFolder.js';
import { useMailActions } from '@/composables/useMailActions.js';
import { createTag } from '@/utils/mail-group.js';

const {t} = useI18n();
const settingStore = useSettingStore();
const folderStore = useFolderStore();
const tagStore = useTagStore();
const uiStore = useUiStore();
const route = useRoute();
const currentFolder = useCurrentFolder()
const { moveMessages } = useMailActions()
const busy = ref(false)
const editor = computed(() => uiStore.folderEditor)
const foldersOpen = computed({
  get: () => uiStore.foldersOpen ?? true,
  set: value => { uiStore.foldersOpen = value }
})
watch([() => folderStore.loaded, () => route.params.folderName, () => route.params.folderId], ([loaded, name, id]) => {
  if (loaded && (name || id) && !currentFolder.value) router.replace({ name: 'email' })
})
const logoUrl = `${import.meta.env.BASE_URL}mail.png`
const titleUsesDisplayFont = computed(() => !/\p{Script=Han}/u.test(settingStore.settings.title || ''))

function openCompose() {
  callWriter(uiStore, 'open')
}

onMounted(() => {
  void Promise.allSettled([folderStore.loaded ? null : folderStore.refreshFolders(), tagStore.refreshTags()])
});

async function saveFolder() {
  const { id, name, icon, emailIds } = editor.value
  if (busy.value || !name.trim()) return
  busy.value = true
  try {
    if (id) {
      await folderUpdate(id, name, icon)
      if (route.name === 'folder' && currentFolder.value?.folderId === id) {
        await router.replace({ name: 'email-folder', params: { folderId: id } })
      }
    } else {
      const folder = await folderAdd(name, icon)
      editor.value.open = false
      if (emailIds.length) await moveMessages(folder.folderId, emailIds, folder.name)
    }
    editor.value.open = false
    ElMessage.success(t(id ? 'folderUpdated' : 'folderCreated'))
  } catch {} finally {
    busy.value = false
    await folderStore.refreshFolders().catch(() => {})
  }
}

async function folderCommand(folder, command) {
  if (command === 'edit') return uiStore.openFolderEditor(folder)
  if (command === 'delete') return handleDeleteFolder(folder)
  if (busy.value) return
  busy.value = true
  try {
    await folderSort(folder.folderId, command)
    await folderStore.refreshFolders()
  } catch {} finally {
    busy.value = false
  }
}

async function handleDeleteFolder(f) {
  try {
    await ElMessageBox.confirm(
      t('confirmDeleteFolder', {name: f.name}),
      {confirmButtonText: t('confirm'), cancelButtonText: t('cancel'), type: 'warning'}
    );
    await folderDelete(f.folderId);
    if (currentFolder.value?.folderId === f.folderId) {
      await router.replace({ name: 'email' })
    }
    await folderStore.refreshFolders();
    ElMessage.success(t('folderDeleted'));
  } catch {}
}

function openAddTag() {
  return createTag(t)
}

async function handleDeleteTag(tg) {
  try {
    await ElMessageBox.confirm(
      t('confirmDeleteTag', {name: tg.name}),
      {confirmButtonText: t('confirm'), cancelButtonText: t('cancel'), type: 'warning'}
    );
    await tagDelete(tg.tagId);
    if (String(route.params.tagId ?? route.query.tag) === String(tg.tagId)) {
      await router.replace({ name: 'email' })
    }
    await tagStore.refreshTags();
    ElMessage.success(t('tagDeleted'));
  } catch {}
}
</script>

<style lang="scss" scoped>

@font-face {
  font-family: "BAHAMASB";
  src: url("/fonts/BAHAMASB.woff") format("woff");
  font-weight: normal;
  font-style: normal;
  font-display: swap;
}

.title {
  margin: 10px 6px;
  height: 45px;
  border-radius: 6px;
  display: flex;
  position: relative;
  font-size: 18px;
  font-weight: 600;
  align-items: center;
  justify-content: flex-start;
  gap: 10px;
  color: #ffffff;
  transition: all 0.3s ease;
  max-width: 240px;
  padding: 0 10px;
  > div {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    max-width: calc(240px - 20px - 32px - 5px);
  }

  .logo {
    width: 36px;
    height: 36px;
    flex-shrink: 0;
    object-fit: contain;
  }

  .user-right-icon {
    align-self: center;
    position: absolute;
    font-size: 12px;
    right: 8px;
    color: #ffffff;
  }

}

.title.title-display {
  font-family: "BAHAMASB", Inter, "Helvetica Neue", Helvetica, sans-serif;
  font-size: 22px;
  font-weight: normal;
}

.compose-bar {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: calc(100% - 24px);
  height: 42px;
  margin-right: 12px;
  margin-left: 12px;
  margin-bottom: 15px;
  border: 0;
  border-radius: 8px;
  background: #1890ff;
  color: #ffffff;
  font-family: inherit;
  font-size: 15px;
  line-height: 1;
  cursor: pointer;

  &:hover {
    background: #1064c0;
  }

  @media (max-width: 767px) {
    display: none;
  }
}

.manage-title {
  margin-top: 12px;
  padding-left: 20px;
  color: #fff;
}

.el-menu-item {
  margin: 3px 12px !important;
  border-radius: 6px;
  height: 36px;
  padding: 10px !important;
}

.choose-item {
  font-weight: 400;
  background: var(--aside-menu-active-background) !important;
  backdrop-filter: blur(4px);
}

@media (hover: hover) {
  .el-menu-item:hover {
    background: rgba(255, 255, 255, 0.08) !important;
  }
}

.menu-name {
  user-select: none;
}


:deep(.el-scrollbar__wrap--hidden-default ) {
  background: var(--aside-backgound) !important;
}

:deep(.el-menu-item) {
  background: var(--aside-backgound);
}

:deep(.el-menu) {
  background: var(--aside-backgound);
}

.el-menu {
  border-right: 0;
  width: 260px;
}

:deep(.el-divider__text) {
  background: var(--aside-backgound);
  color: #FFFFFF;
}

.scroll {

}

.section-title {
  font-size: 12px;
  color: rgba(255, 255, 255, 0.5);
  text-transform: uppercase;
  letter-spacing: 1px;
}

.section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 20px 4px;
}

.manage-link {
  border: 0;
  background: transparent;
  cursor: pointer;
  padding: 0;
  text-align: left;
  font: inherit;
}

.section-add-icon {
  color: rgba(255, 255, 255, 0.4);
  cursor: pointer;
  padding: 2px;
  border-radius: 50%;
  &:hover {
    color: #fff;
    background: rgba(255, 255, 255, 0.1);
  }
}

.item-delete-icon {
  color: rgba(255, 255, 255, 0.3);
  margin-left: auto;
  padding: 2px;
  border-radius: 50%;
  opacity: 0;
  transition: opacity 0.2s, color 0.2s;
}

.el-menu-item:hover .item-delete-icon {
  opacity: 1;
  &:hover {
    color: #f56c6c;
  }
}

.tag-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  display: inline-block;
  flex-shrink: 0;
}
.section-action {
  background: none;
  color: inherit;
  border: 0;
  padding: 0;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
}
</style>
