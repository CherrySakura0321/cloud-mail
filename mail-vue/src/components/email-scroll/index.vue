<template>
  <div class="email-container">
    <div class="header-actions">
      <el-checkbox
          v-model="checkAll"
          :indeterminate="isIndeterminate"
          :disabled="!visibleEmails.length || loading"
          @change="handleCheckAllChange"
      >
      </el-checkbox>
      <div class="header-left" :style="'padding-left:' + actionLeft">

        <Icon class="icon reload" icon="ion:reload" width="18" height="18" @click="refresh"/>
        <slot name="first"></slot>
        <ActionTip v-if="getSelectedMailsIds().length && canDelete" :label="t(deleteLabel)">
          <button class="mail-action icon" type="button" :aria-label="t(deleteLabel)" @click="handleDelete">
            <Icon icon="uiw:delete" width="16" height="16" />
          </button>
        </ActionTip>
        <ActionTip v-if="isTrash && getSelectedMailsIds().length" :label="t('restoreMail')">
          <button class="mail-action icon" type="button" :aria-label="t('restoreMail')" @click="restoreSelection">
            <Icon icon="carbon:reset-alt" width="19" height="19" />
          </button>
        </ActionTip>
        <ActionTip v-if="showUnread && selectedReceived.length" :label="t('markAsRead')">
          <button class="mail-action icon" type="button" :aria-label="t('markAsRead')" @click="setReadState(selectedReceived, EmailUnreadEnum.READ)">
            <Icon icon="fluent:mail-read-20-regular" width="21" height="21" />
          </button>
        </ActionTip>
        <ActionTip v-if="showUnread && selectedReceived.length" :label="t('markAsUnread')">
          <button class="mail-action icon" type="button" :aria-label="t('markAsUnread')" @click="setReadState(selectedReceived, EmailUnreadEnum.UNREAD)">
            <Icon icon="fluent:mail-unread-20-regular" width="21" height="21" />
          </button>
        </ActionTip>
        <Icon class="icon" icon="mdi:folder-outline" width="18" height="18"
              v-if="canOrganize && getSelectedMailsIds().length"
              @click="openGroup('folder', true)" :title="t('batchMoveFolder')"/>
        <Icon class="icon" icon="mdi:tag-outline" width="18" height="18"
              v-if="canOrganize && getSelectedMailsIds().length"
              @click="openGroup('tag', true)" :title="t('batchAddTag')"/>
      </div>

      <div class="header-right">
        <span v-if="isTrash && !firstLoad && settingStore.settings.trashCleanDays > 0" class="trash-cleanup-hint" :class="{ 'has-selection': checkedEmailCount }">
          {{ t('trashCleanupHint', { days: settingStore.settings.trashCleanDays }) }}
        </span>
        <span class="email-count" v-if="visibleTotal">{{ $t('emailCount', {total: visibleTotal}) }}</span>
        <Icon v-if="showAccountIcon" class="more-icon icon" width="16" height="16" icon="akar-icons:dot-grid-fill"
              @click="changeAccountShow"/>
      </div>
    </div>

    <div ref="scroll" class="scroll">
      <UseVirtualList ref="scrollbarRef"
                        @scroll="onScroll"
                        :list="list"
                        :options="{ itemHeight: itemHeight, overscan: 15 }"
                        class="virtual"
                        style="height: 100%"
                        v-if="!loading && visibleEmails.length > 0"
                        :key="keyCount"
        >
          <template #default="{ data: item, index }" >
            <div :class="['email-row', props.type, { 'right-checked': item.rightChecked }]"
                 :data-checked="item.checked"
                 @pointerenter="schedulePrefetch($event, item.emailId)"
                 @pointerleave="cancelPrefetch"
                 @pointerdown="cancelPrefetch"
                 @click="jumpDetails(item)"
                 v-if="!item.expand"
                 :key="item.emailId"
                 @contextmenu="handleContextmenu($event, item)"
            >
              <el-checkbox :class=" props.type === 'all-email' ? 'all-email-checkbox' : 'checkbox'"
                           v-model="item.checked"
                           :disabled="!item.checked && isSelectMax"
                           @click.stop></el-checkbox>
              <div @click.stop="starChange(item)" class="pc-star" v-if="showStar">
                <Icon v-if="item.isStar" icon="fluent-color:star-16" width="20" height="20"/>
                <Icon v-else icon="solar:star-line-duotone" width="18" height="18"/>
              </div>
              <div v-if="!showStar"></div>
              <div class="title" :class="accountShow ? 'title-column' : 'title-column'">

                <div class="email-sender" :style=" (showStatus ? 'gap: 10px;' : '') + ((readState(item) === EmailUnreadEnum.UNREAD && showUnread)  ? 'font-weight: bold' : '')">
                  <div class="email-status" v-if="showStatus">
                    <el-tooltip v-if="item.statusIcon" effect="dark" :content="item.statusIcon.content">
                      <Icon :icon="item.statusIcon.icon" :style="`color: ${item.statusIcon.color}`" width="20" height="20"/>
                    </el-tooltip>
                    <div class="del-status" v-if="item.isDel && item.status !== 6">
                      <el-tooltip effect="dark" :content="item.isDelContent">
                        <Icon class="icon" icon="mdi:email-remove" width="20" height="20"/>
                      </el-tooltip>
                    </div>
                  </div>
                  <div v-else></div>
                  <span class="name">
                    <span>
                      <div class="unread" v-if="isMobile && (readState(item) === EmailUnreadEnum.UNREAD && showUnread) "/>
                      <slot name="name" :email="item"><span v-html="item.nameHtml"></span></slot>
                    </span>
                    <span>
                      <Icon v-if="item.isStar" icon="fluent-color:star-16" width="18" height="18"/>
                    </span>
                  </span>
                  <span class="phone-time">{{ item.formatCreateTime }}</span>
                </div>
                <div>
                  <div class="email-text">
                    <span class="email-subject" :style="(readState(item) === EmailUnreadEnum.UNREAD && showUnread)  ? 'font-weight: bold' : ''">
                      <div class="unread" v-if="!isMobile && (readState(item) === EmailUnreadEnum.UNREAD && showUnread) "/>
                      <span v-if="item.code" class="code-tag" @click.stop="copyCode(item.code)">[{{ t('codeLabel') }}{{ item.code }}]</span>
                      <span class="subject-text">
                        <slot name="subject" :email="item" >
                          <span v-html="item.subjectHtml"></span>
                        </slot>
                      </span>
                    </span>
                    <span class="email-content" v-html="item.listHtml"></span>
                  </div>
                  <div class="user-info" v-if="showUserInfo">
                    <div class="user">
                      <span>
                        <Icon icon="mynaui:user" width="20" height="20"/>
                      </span>
                      <span v-html="item.userEmailHtml"></span>
                    </div>
                    <div class="account">
                      <span>
                        <Icon icon="mdi-light:email" width="20" height="20"/>
                      </span>
                      <span v-html="item.accountEmailHtml"></span>
                    </div>
                  </div>
                </div>
              </div>
              <div class="email-right" :style="showUserInfo ? 'align-self: start;':''">
                <span class="email-time" :style="(readState(item) === EmailUnreadEnum.UNREAD && showUnread) ? 'font-weight: bold' : ''">{{ item.formatCreateTime }}</span>
              </div>
            </div>
            <skeletonBlock v-else-if="item.expand === 'loading'"
                           :rows="1"
                           :showStar="showStar"
                           :accountShow="accountShow"
                           :showStatus="showStatus"
                           :showUserInfo="showUserInfo"
                           :type="type"/>
            <div class="noLoading" v-else-if="item.expand === 'noMoreData'">
              <div>{{ $t('noMoreData') }}</div>
            </div>
          </template>
        </UseVirtualList>
      <skeletonBlock v-if="firstLoad && showFirstLoading"
                       :rows="20"
                       :showStar="showStar"
                       :accountShow="accountShow"
                       :showStatus="showStatus"
                       :showUserInfo="showUserInfo"
                       :type="type"/>
      <skeletonBlock v-if="loading"
                       :rows="skeletonRows"
                       :showStar="showStar"
                       :accountShow="accountShow"
                       :showStatus="showStatus"
                       :showUserInfo="showUserInfo"
                       :type="type"/>
      <div class="empty" v-if="noLoading && visibleEmails.length === 0 && !loading">
        <el-empty :image-size="isMobile ? 120 : null" :description="$t('noMessagesFound')"/>
      </div>
    </div>
    <el-dropdown
        ref="dropdownRef"
        @visible-change="visibleChange"
        :virtual-ref="triggerRef"
        :show-arrow="false"
        :popper-options="{
      modifiers: [{ name: 'offset', options: { offset: [0, 0] } }],
    }"
        virtual-triggering
        trigger="contextmenu"
        placement="bottom-start"
    >
      <template #dropdown>
        <el-dropdown-menu>
          <el-dropdown-item v-if="rightClickEmail.code" @click="copyCode(rightClickEmail.code)" >
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="fluent-color:clipboard-24" width="20" height="20" />
                <span>{{t('copyCode')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="showUnread && rightClickEmail.type === 0" @click="toggleRead(rightClickEmail)" >
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="fluent:mail-read-20-regular" width="20" height="20" />
                <span>{{t(rightClickEmail.unread === EmailUnreadEnum.UNREAD ? 'markAsRead' : 'markAsUnread')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="canOrganize && rightClickEmail.type === 0 && hasPerm('email:send')" @click="openReply(rightClickEmail)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="fluent-mdl2:reply" width="19" height="19"  />
                <span>{{t('reply')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="canOrganize && hasPerm('email:send')" @click="openForward(rightClickEmail)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="iconoir:arrow-up-right" width="19" height="19"  />
                <span>{{t('forward')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="canOrganize || isTrash" @click="starChange(rightClickEmail)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="solar:star-line-duotone" width="19" height="19"/>
                <span>{{t('star')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="props.type === 'all-email'" @click="handleSearch('user', rightClickEmail.userEmail)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="iconoir:search" width="20" height="20" />
                <span>{{t('searchUser')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="props.type === 'all-email' " @click="handleSearch('account', rightClickEmail.toEmail)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="iconoir:search" width="20" height="20" />
                <span>{{t('searchEmail')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="props.type === 'all-email' " @click="handleSearch('name', rightClickEmail.name)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="iconoir:search" width="20" height="20" />
                <span>{{t('searchSender')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="canOrganize" @click="openGroup('folder', false)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="mdi:folder-outline" width="18" height="18" />
                <span>{{t('moveToFolder')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="canOrganize" @click="openGroup('tag', false)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="mdi:tag-outline" width="18" height="18" />
                <span>{{t('addTag')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="isTrash" @click="restoreMessages([rightClickEmail.emailId])">
            <div class="right-dropdown-item">
              <Icon icon="carbon:reset-alt" width="19" height="19" />
              <span>{{t('restoreMail')}}</span>
            </div>
          </el-dropdown-item>
          <el-dropdown-item v-if="canDelete" @click="rightDelete(rightClickEmail.emailId)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="uiw:delete" width="16" height="20" style="margin-left: 1px;margin-right: 3px" />
                <span>{{t(deleteLabel)}}</span>
              </div>
            </template>
          </el-dropdown-item>
        </el-dropdown-menu>
      </template>
    </el-dropdown>

    <el-dialog v-model="showFolderDialog" :title="t(groupBatch ? 'batchMoveFolder' : 'selectFolder')" width="360px" append-to-body>
      <div v-loading="organizing" class="rc-dialog-list">
        <button type="button" class="rc-dialog-item" v-for="folder in folderStore.folders" :key="folder.folderId" @click="moveMessages(folder.folderId)">
          <Icon :icon="folder.icon || 'mdi:folder-outline'" width="18" height="18" />
          <span>{{ folder.name }}</span>
        </button>
        <div v-if="!folderStore.folders.length" class="rc-dialog-empty">{{ t('noFolder') }}</div>
      </div>
      <div class="rc-dialog-footer">
        <el-button size="small" :disabled="organizing" @click="moveMessages(null)">{{ t('removeFolder') }}</el-button>
        <el-button v-if="hasPerm('folder:add')" size="small" :disabled="organizing" @click="createGroup('folder')">{{ t('createFolder') }}</el-button>
      </div>
    </el-dialog>

    <el-dialog v-model="showTagDialog" :title="t(groupBatch ? (batchTagMode === 'add' ? 'batchAddTag' : 'batchRemoveTag') : 'selectTags')" width="360px" append-to-body>
      <div v-if="groupBatch" class="batch-mode-switch">
        <el-button :type="batchTagMode === 'add' ? 'primary' : ''" :disabled="organizing" @click="batchTagMode = 'add'">{{ t('addTag') }}</el-button>
        <el-button :type="batchTagMode === 'remove' ? 'primary' : ''" :disabled="organizing" @click="batchTagMode = 'remove'">{{ t('removeTag') }}</el-button>
      </div>
      <div v-loading="organizing" class="rc-dialog-list rc-tag-list">
        <el-check-tag v-for="tag in tagStore.tags" :key="tag.tagId" :checked="!groupBatch && tagChecked(tag.tagId)" @change="changeTag(tag)">
          <span class="tag-dot" :style="{background: tag.color}"></span>
          {{ tag.name }}
        </el-check-tag>
        <div v-if="!tagStore.tags.length" class="rc-dialog-empty">{{ t('noTags') }}</div>
      </div>
      <div class="rc-dialog-footer">
        <el-button size="small" :disabled="organizing" @click="createGroup('tag')">{{ t('createTag') }}</el-button>
      </div>
    </el-dialog>
  </div>
</template>

<script setup>
import {Icon} from "@iconify/vue";
import skeletonBlock from "@/components/email-scroll/skeleton/index.vue"
import {computed, onActivated, onDeactivated, reactive, ref, watch, nextTick, onMounted, onUnmounted } from "vue";
import {useEmailStore} from "@/store/email.js";
import {useAccountStore} from '@/store/account.js';
import {useUiStore} from "@/store/ui.js";
import {useSettingStore} from "@/store/setting.js";
import {recipientNames} from '@/utils/mail-recipients.js'
import {sleep} from "@/utils/time-utils.js"
import {fromNow} from "@/utils/day.js";
import {useI18n} from "vue-i18n";
import {EmailUnreadEnum} from "@/enums/email-enum.js";
import { UseVirtualList } from '@vueuse/components'
import { useScroll, useEventListener } from '@vueuse/core'
import {callWriter} from "@/utils/writer-utils.js";
import {useFolderStore} from "@/store/folder.js";
import {useTagStore} from "@/store/tag.js";
import { createTag } from '@/utils/mail-group.js';
import {ElMessage, ElMessageBox} from "element-plus";
import ActionTip from '@/components/email-scroll/action-tip.vue';
import { useMailActions } from '@/composables/useMailActions.js';
import { useMailDetail } from '@/composables/useMailDetail.js';
import { hasPerm } from '@/perm/perm.js';
import { trimMailSearch } from '@/utils/mail-search.js';

const props = defineProps({
  getEmailList: Function,
  grouped: Boolean,
  folderId: [Number, String],
  emailDelete: Function,
  emailRead: Function,
  starAdd: Function,
  starCancel: Function,
  cancelSuccess: Function,
  starSuccess: Function,
  actionLeft: {
    type: String,
    default: '0'
  },
  timeSort: {
    type: Number,
    default: 0,
  },
  showStatus: {
    type: Boolean,
    default: false
  },
  showAccountIcon: {
    type: Boolean,
    default: true,
  },
  showUserInfo: {
    type: Boolean,
    default: false
  },
  showStar: {
    type: Boolean,
    default: true
  },
  allowStar: {
    type: Boolean,
    default: true
  },
  type: {
    type: String,
    default: 'email'
  },
  showFirstLoading: {
    type: Boolean,
    default: true
  },
  showUnread: {
    type: Boolean,
    default: false
  },
  searchParams: { type: Object, default: () => ({}) },
  highlightText: {
    type: String,
    default: ''
  }
})

const emit = defineEmits(['jump', 'refresh-before', 'refresh-success', 'delete-draft', 'right-search'])

const {t} = useI18n()
const settingStore = useSettingStore()
const uiStore = useUiStore();
const emailStore = useEmailStore();
const { changeMail, restoreMail, moveMessages: moveToFolder, readState, setReadState: changeReadState } = useMailActions();
const readDetail = useMailDetail();
const isTrash = computed(() => props.type === 'trash')
const canOrganize = computed(() => ['email', 'send', 'star'].includes(props.type))
const canDelete = computed(() => props.type === 'all-email' ? hasPerm('all-email:delete')
    : props.type === 'draft' || hasPerm('email:delete'))
const deleteLabel = computed(() => isTrash.value ? 'deletePermanently' : canOrganize.value ? 'moveToTrash' : 'delete')
let active = true
let invalidated = false
const loading = ref(false);
const followLoading = ref(false);
const noLoading = ref(false);
const emailList = reactive([])

function removesFromList(action) {
  if (props.type === 'draft') return false
  if (action === 'physics') return true
  if (isTrash.value) return action === 'trashDelete' || action === 'restore'
  return props.type !== 'all-email' && action === 'move'
}

const visibleEmails = computed(() => {
  if (props.type === 'draft' || (!emailStore.pendingRemovals.size && !emailStore.pendingMoves.size)) return emailList
  const folderId = props.grouped ? props.folderId : 0
  return emailList.filter(item => {
    if (removesFromList(emailStore.pendingRemovals.get(item.emailId))) return false
    const destination = emailStore.pendingMoves.get(item.emailId)
    return destination === undefined || folderId == null || !['email', 'send'].includes(props.type)
        || Number(destination) === Number(folderId)
  })
})
const selectedReceived = computed(() => visibleEmails.value.filter(row => row.checked && row.type === 0).map(row => row.emailId))
const expandList = reactive([])
const total = ref(0);
const visibleTotal = computed(() => Math.max(0, total.value - (emailList.length - visibleEmails.value.length)))
const checkAll = ref(false);
const isIndeterminate = ref(false);
const scroll = ref(null)
const firstLoad = ref(true)
let scrollTop = 0
const latestEmail = ref(null)
const scrollbarRef = ref(null)
// iPad can report a Mac platform when requesting desktop websites.
const isMacOS = /Mac/.test(navigator.platform) && navigator.maxTouchPoints <= 1
let reqLock = false
let requestVersion = 0
let queuedRefresh = false
let disposed = false
const changesDuringQuery = new Map()
let isMobile = ref(innerWidth < 1367)
let skeletonRows = 0
const timePaddingRight = ref('');
const keyCount = ref(0);
const dropdownRef = ref(null);
const dropdownCloseLock = ref(false);
const dropdownShow = ref(false);
const rightClickEmail = ref({});
const MAX_SELECT_COUNT = 95;
const checkedEmailCount = ref(0);
const folderStore = useFolderStore();
const tagStore = useTagStore();
const showFolderDialog = ref(false);
const showTagDialog = ref(false);
const batchTagMode = ref('add');
const groupBatch = ref(false);
const groupIds = ref([]);
const organizing = ref(false);
const isSelectMax = computed(() => checkedEmailCount.value >= MAX_SELECT_COUNT);
let timer = null
const position = ref(
    DOMRect.fromRect({
      x: 0,
      y: 0,
    })
)

const triggerRef = ref({
  getBoundingClientRect() {
    return position.value;
  }
})

const queryParam = reactive({
  size: 50
});

defineExpose({
  refreshList,
  deleteEmail,
  addItem,
  handleList,
  emailList,
  firstLoad,
  latestEmail,
  noLoading,
  total
})

onActivated(() => {
  active = true
  if (invalidated) {
    invalidated = false
    refreshList()
    return
  }
  requestAnimationFrame(() => {
    const index = scrollTop / itemHeight.value
    scrollbarRef.value?.scrollTo(index);
  })
})

onDeactivated(() => { active = false })

onMounted(() => {
  timer = setInterval(() => {
    emailList.forEach(email => {
      email.formatCreateTime = fromNow(email.createTime);
    })
  }, 1000 * 60);
})

onUnmounted(() => {
  disposed = true
  clearInterval(timer)
})

void getEmailList()
useEventListener(window, 'resize', () => {
  isMobile.value = innerWidth < 1367
})

function onScroll(e) {
  scrollTop = e.target.scrollTop;
}

const { arrivedState } = useScroll(scrollbarRef, {
  offset: { bottom: isMobile.value ? 2200 : 1500 }
})


const list = computed(() => {
  return [...visibleEmails.value, ...expandList]
})

const itemHeight = computed(() => {
    if (props.type === 'all-email') {
      return isMobile.value ? 132 : 65;
    } else  {
      return isMobile.value ? 83 : 48;
    }
})

watch(() => visibleEmails.value.length, () => {
  updateHasScrollbar();
})

watch(scrollbarRef, () => {
  updateHasScrollbar();
})

// 强制刷新 (itemHeight 更改后虚拟滚动列表不会自己更新)
watch(itemHeight, () => {
  keyCount.value ++
})

watch(followLoading, (isFollowLoading) => {
  if (isFollowLoading) {
    expandList.push({
      emailId: 0,
      expand: 'loading'
    })
  } else {
    const index = expandList.findIndex(item => item.expand === 'loading')
    if (index >= 0) expandList.splice(index, 1);
  }
});

watch(noLoading, (isNoLoading) => {
  if (isNoLoading) {
    expandList.push({
      emailId: 0,
      expand: 'noMoreData'
    })
  } else {
    const index = expandList.findIndex(item => item.expand === 'noMoreData')
    if (index >= 0) expandList.splice(index, 1);
  }
})


// 监听是否到达底部
watch(() => arrivedState.bottom, (isBottom) => {
  if (isBottom && !loading.value) {
    loadData();
  }
});

watch(
    () => visibleEmails.value.map(item => item.checked),
    updateCheckStatus,
    {deep: true}
);


function invalidateList() {
  if (active) refreshList()
  else invalidated = true
}

watch(() => emailStore.mailChange, change => {
  if (!change || props.type === 'draft') return
  if (change.action === 'read' || change.action === 'moveToFolder') {
    const patch = change.action === 'read' ? { unread: change.unread } : { folderId: change.folderId || null }
    const ids = new Set(change.ids)
    for (const item of emailList) if (ids.has(item.emailId)) Object.assign(item, patch)
    if (reqLock) for (const id of ids) changesDuringQuery.set(id, { ...changesDuringQuery.get(id), ...patch })
  }
  if (reqLock && removesFromList(change.action)) {
    for (const id of change.ids) changesDuringQuery.set(id, { removed: true })
  }
  if (change.action === 'move') {
    if (isTrash.value || props.type === 'all-email') invalidateList()
    else deleteEmail(change.ids)
  } else if (change.action === 'restore') {
    if (isTrash.value) deleteEmail(change.ids)
    else invalidateList()
  } else if (change.action === 'trashDelete' || change.action === 'physics') {
    deleteEmail(change.ids)
    if (props.type === 'all-email' && change.action === 'trashDelete') invalidateList()
  } else if (change.action === 'moveToFolder' && (props.type === 'email' || props.type === 'send')) {
    invalidateList()
  }
}, { flush: 'sync' })

watch(() => emailStore.organizationRevision, () => {
  if (props.grouped) invalidateList()
})

watch(() => emailStore.cancelStarEmailId, () => {
  emailList.forEach(email => {
    if (email.emailId === emailStore.cancelStarEmailId) {
      email.isStar = 0
    }
  })
})

watch(() => emailStore.addStarEmailId, () => {
  emailList.forEach(email => {
    if (email.emailId === emailStore.addStarEmailId) {
      email.isStar = 1
    }
  })
})

useEventListener(window, 'wheel', () => {
  if (dropdownShow.value) {
    dropdownRef.value?.handleClose();
  }
})

async function openWriter(method, message) {
  const full = await readDetail(message.emailId, props.type === 'all-email')
  if (full && active && !disposed) callWriter(uiStore, method, full)
}

function openReply(email) {
  return openWriter('openReply', email)
}

function openForward(email) {
  return openWriter('openForward', email)
}

function visibleChange(e) {
  dropdownShow.value = e;
  dropdownCloseLock.value = true;
  setTimeout(() => {
    dropdownCloseLock.value = false;
  },1500)

  if (!e && rightClickEmail.value.rightChecked) {
    rightClickEmail.value.rightChecked = false
  }
}

const handleContextmenu = (event, email) => {

  if (props.type === 'draft') {
    return
  }

  if (rightClickEmail.value.rightChecked) {
    rightClickEmail.value.rightChecked = false
  }

  const { clientX, clientY } = event
  position.value = DOMRect.fromRect({
    x: clientX,
    y: clientY,
  })
  event.preventDefault();
  dropdownRef.value?.handleOpen();

  rightClickEmail.value = email;
  rightClickEmail.value.rightChecked = true
}

function openGroup(kind, batch) {
  const ids = batch ? getSelectedMailsIds() : [rightClickEmail.value.emailId].filter(Boolean)
  if (!ids.length) return
  groupIds.value = ids
  groupBatch.value = batch
  batchTagMode.value = 'add'
  if (kind === 'folder') showFolderDialog.value = true
  else showTagDialog.value = true
}

function tagChecked(tagId) {
  const message = emailList.find(item => item.emailId === groupIds.value[0])
  return Boolean(message?.tagList?.some(tag => tag.tagId === tagId))
}

async function moveMessages(folderId) {
  if (organizing.value) return
  const ids = groupIds.value
  organizing.value = true
  try {
    if (await moveToFolder(folderId, ids)) showFolderDialog.value = false
  } catch {} finally {
    organizing.value = false
  }
}

async function changeTag(tag) {
  if (organizing.value) return
  const ids = groupIds.value
  const batch = groupBatch.value
  const mode = batch ? batchTagMode.value : tagChecked(tag.tagId) ? 'remove' : 'add'
  organizing.value = true
  try {
    await emailStore.changeTags(ids, [tag], mode)
    if (props.grouped) {
      showTagDialog.value = false
    }
    if (batch) {
      showTagDialog.value = false
      ElMessage.success(t(mode === 'remove' ? 'batchRemoveTagSuccess' : 'batchTagSuccess'))
    }
  } catch {} finally {
    organizing.value = false
  }
}

function createGroup(kind) {
  if (kind === 'folder') {
    showFolderDialog.value = false
    uiStore.openFolderEditor(null, groupIds.value)
    return
  }
  return createTag(t)
}

function updateHasScrollbar() {
  nextTick(() => {

    if (isMacOS) {
      timePaddingRight.value = '15px'
      return
    }

    const doc = document.querySelector('.virtual');
    if (doc) {
      if (doc.scrollHeight > doc.clientHeight) {
        timePaddingRight.value = '6px';
      } else {
        timePaddingRight.value = '15px'
      }
    }
  })
}

function getSkeletonRows() {
  if (emailList.length > 20) return skeletonRows = 20
  if (emailList.length === 0) return skeletonRows = 1
  skeletonRows = emailList.length
}

const accountShow = computed(() => {
  return uiStore.accountShow && settingStore.settings.manyEmail === 0
})

const togglingStars = new Set()
async function starChange(email) {
  const id = email.emailId
  if ((!email.isStar && !props.allowStar) || togglingStars.has(id)) return
  togglingStars.add(id)
  try {
    const starred = email.isStar ? 0 : 1
    await (starred ? props.starAdd?.(id) : props.starCancel?.(id))
    email.isStar = starred
    emailStore.updateMessages([id], message => { message.isStar = starred })
    if (starred) {
      emailStore.addStarEmailId = id
      props.starSuccess?.(email)
    } else {
      emailStore.cancelStarEmailId = id
      props.cancelSuccess?.(email)
    }
  } catch {} finally {
    togglingStars.delete(id)
  }
}

function changeAccountShow() {
  uiStore.accountShow = !uiStore.accountShow;
}

async function setReadState(ids, unread) {
  if (props.emailRead && await changeReadState(ids, unread, props.emailRead)) {
    const marked = new Set(ids)
    for (const row of emailList) {
      if (!marked.has(row.emailId)) continue
      row.checked = false
    }
  }
}

function toggleRead(email) {
  const unread = readState(email) === EmailUnreadEnum.UNREAD ? EmailUnreadEnum.READ : EmailUnreadEnum.UNREAD
  void setReadState([email.emailId], unread)
}

async function restoreMessages(ids) {
  try {
    await restoreMail(ids)
  } catch {}
}

function restoreSelection() {
  return restoreMessages(getSelectedMailsIds())
}

async function deleteMessages(ids, confirmKey) {
  if (!canDelete.value || !props.emailDelete) return
  const action = props.type === 'all-email' ? 'physics' : isTrash.value ? 'trashDelete' : 'move'
  try {
    await changeMail(action, ids, props.emailDelete, confirmKey)
  } catch {}
}

function rightDelete(emailId) {
  return deleteMessages([emailId], props.type === 'all-email' || isTrash.value ? 'delOneEmailConfirm' : undefined)
}

function handleSearch(type, value) {
  emit('right-search', type, value);
}

async function copyCode(code) {
  try {
    await navigator.clipboard.writeText(code);
    ElMessage({
      message: t('copySuccessMsg'),
      type: 'success',
      plain: true
    })
  } catch (err) {
    console.error(`${t('copyFailMsg')}:`, err);
    ElMessage({
      message: t('copyFailMsg'),
      type: 'error',
      plain: true
    })
  }
}

async function handleDelete() {
  if (props.type !== 'draft') return deleteMessages(getSelectedMailsIds(), isTrash.value || props.type === 'all-email'
      ? 'delEmailsConfirm' : 'moveToTrashConfirm')
  try {
    await ElMessageBox.confirm(t('delEmailsConfirm'), {
      confirmButtonText: t('confirm'), cancelButtonText: t('cancel'), type: 'warning'
    })
    emit('delete-draft', getSelectedDraftsIds())
  } catch {}
}

function deleteEmail(emailIds) {
  const ids = new Set(emailIds)
  let removed = 0
  for (let index = emailList.length - 1; index >= 0; index--) {
    if (!ids.has(emailList[index].emailId)) continue
    emailList.splice(index, 1)
    removed++
  }
  if (removed) {
    total.value = Math.max(0, (total.value ?? 0) - removed)
    if (emailList.length < queryParam.size && !noLoading.value) invalidateList()
  }
}

function addItem(email) {

  const existIndex = emailList.findIndex(item => item.emailId === email.emailId)

  if (existIndex > -1) {
    return false;
  }

  email.formatCreateTime = fromNow(email.createTime);

  if (props.timeSort) {
    if (noLoading.value) {
      handleList([email]);
      emailList.push(email);
    }

    if (email.emailId > latestEmail.value?.emailId) {
      latestEmail.value = email
    }

    total.value++
    return true;
  }


  const index = emailList.findIndex(item => item.emailId < email.emailId)

  if (index !== -1) {
    handleList([email]);
    emailList.splice(index, 0, email);
  } else {
    if (noLoading.value) {
      handleList([email]);
      emailList.push(email);
    }
  }

  if (email.emailId > latestEmail.value?.emailId) {
    latestEmail.value = email
  }

  total.value++
  return true;
}

function handleCheckAllChange(val) {
  if (val) {
    let count = 0;
    visibleEmails.value.forEach(item => {
      if (count < MAX_SELECT_COUNT) {
        item.checked = true;
        count++;
      } else {
        item.checked = false;
      }
    });
  } else {
    visibleEmails.value.forEach(item => item.checked = false);
  }
  isIndeterminate.value = false;
}

// 获取选中的邮件列表id
function getSelectedMailsIds() {
  return visibleEmails.value.filter(item => item.checked).map(item => item.emailId);
}

function getSelectedDraftsIds() {
  return visibleEmails.value.filter(item => item.checked).map(item => item.draftId);
}

function updateCheckStatus() {
  const checkedCount = visibleEmails.value.filter(item => item.checked).length;
  checkedEmailCount.value = checkedCount;
  const atMax = checkedCount >= MAX_SELECT_COUNT;
  checkAll.value = visibleEmails.value.length > 0 && (checkedCount === visibleEmails.value.length || atMax);
  isIndeterminate.value = checkedCount > 0 && !checkAll.value;
}

function toggleRowChecked(email) {
  if (!email.checked && isSelectMax.value) {
    return
  }
  email.checked = !email.checked
}

let hoverTimer
function cancelPrefetch() {
  clearTimeout(hoverTimer)
}

function schedulePrefetch(event, id) {
  cancelPrefetch()
  if (event.pointerType !== 'mouse' || !id || props.type === 'draft') return
  const row = event.currentTarget
  const admin = props.type === 'all-email'
  hoverTimer = setTimeout(() => {
    if (!row.isConnected || !row.matches(':hover') || checkedEmailCount.value || dropdownShow.value) return
    if (!emailStore.cachedDetail(id, admin)) emailStore.loadDetail(id, admin, undefined, true).catch(() => {})
  }, 120)
}

watch(() => useAccountStore().currentAccountId, cancelPrefetch, {flush: 'sync'})
onDeactivated(cancelPrefetch)
onUnmounted(cancelPrefetch)

function jumpDetails(email) {
  cancelPrefetch()

  if (dropdownShow.value) {
    dropdownRef.value.handleClose();
    return;
  }

  if (!dropdownCloseLock.value) {
    const sel = window.getSelection();
    if (sel.toString().trim()) {
      return
    }
  }

  if (checkedEmailCount.value > 0) {
    toggleRowChecked(email)
    return
  }

  emit('jump', email)
}


function getEmailList(refresh = false) {

  if (disposed) return Promise.resolve(false)
  if (reqLock) {
    if (refresh) {
      queuedRefresh = true
      requestVersion++
    }
    return Promise.resolve(false)
  }
  const version = ++requestVersion

  let emailId = emailList.at(-1)?.emailId ?? 0;
  const createTime = refresh ? undefined : emailList.at(-1)?.createTime;

  reqLock = true

  if (!refresh) {

    if (loading.value || noLoading.value) {
      reqLock = false
      return Promise.resolve(false)
    }

  } else {
    getSkeletonRows()
    emailId = 0
    loading.value = true
    scrollTop = 0
  }

  if (emailList.length === 0) {
    loading.value = true
  } else {
    followLoading.value = !refresh;
  }
  let start = Date.now();

  return props.getEmailList(emailId, queryParam.size, createTime).then(async data => {
    let end = Date.now();
    let duration = end - start;
    if (duration < 300 && !emailId) {
        await sleep(300 - duration)
    }
    if (disposed || requestVersion !== version) return false
    firstLoad.value = false

    let list = data.list.filter(item => !changesDuringQuery.get(item.emailId)?.removed).map(item => ({
      ...item,
      ...changesDuringQuery.get(item.emailId),
      checked: false
    }));


    if (refresh) {
      emailList.length = 0
    }

    if (!emailId) {
      latestEmail.value = data.latestEmail
      total.value = data.total
    }

    handleList(list);
    emailList.push(...list);
    if (refresh) scrollbarRef.value?.setScrollTop(0);

    noLoading.value = data.list.length < queryParam.size;
    followLoading.value = data.list.length >= queryParam.size;

    return true;
  }).catch(() => {
    if (requestVersion === version) followLoading.value = false
    return false
  }).finally(() => {
    changesDuringQuery.clear()
    loading.value = false
    reqLock = false
    if (queuedRefresh && !disposed) {
      queuedRefresh = false
      void getEmailList(true)
    }
  })
}

function handleList(list) {
  list.forEach(email => {
    email.formatCreateTime = fromNow(email.createTime);
    email.test = t('received')
    const statusIconMap = {
      0: { icon: 'ic:round-mark-email-read', color: '#51C76B', content: t('received') },
      1: { icon: 'bi:send-arrow-up-fill',  color: '#51C76B', content: t('sent') },
      2: { icon: 'bi:send-check-fill',     color: '#51C76B', content: t('delivered') },
      3: { icon: 'bi:send-x-fill',         color: '#F56C6C', content: t('bounced') },
      8: { icon: 'bi:send-x-fill',         color: '#F56C6C', content: t('bounced') },
      4: { icon: 'bi:send-exclamation-fill', color: '#FBBD08', content: t('complained') },
      5: { icon: 'bi:send-arrow-up-fill',  color: '#FBBD08', content: t('delayed') },
      7: { icon: 'ic:round-mark-email-read', color: '#FBBD08', content: t('noRecipient') },
    };

    if (email.isDel) {
      email.isDelContent = t(email.isDel === 2 ? 'trash' : 'selectDeleted');
    }
    email.statusIcon = statusIconMap[email.status];
    applyHighlight(email);
  })
}

const highlightField = computed(() => props.searchParams.type)

function applyHighlight(email) {
  const field = highlightField.value
  const draft = props.type === 'draft'
  if (props.type === 'send' && field !== 'recipientAddress') {
    email.nameHtml = renderHighlight(recipientNames(email), 'recipientName')
  } else if (field === 'senderAddress') {
    email.nameHtml = renderHighlight(email.sendEmail, 'senderAddress')
  } else if (draft && field !== 'sender') {
    email.nameHtml = renderHighlight(email.receiveEmail?.join(','), 'recipientAddress')
  } else if (field === 'recipientAddress') {
    email.nameHtml = renderHighlight(email.toEmail, 'recipientAddress')
  } else {
    email.nameHtml = renderHighlight(email.name, 'sender')
  }
  email.subjectHtml = renderHighlight(email.subject, 'subject')
  email.listHtml = renderHighlight(draft ? email.text : (email.summary ?? email.listText ?? email.text), 'content')
  email.userEmailHtml = renderHighlight(email.userEmail, 'user')
  email.accountEmailHtml = renderHighlight(email.type === 0 ? email.toEmail : email.sendEmail, 'account')
}

watch([() => props.searchParams.text, () => props.searchParams.type], () => {
  emailList.forEach(applyHighlight);
})

function refresh() {
  emit('refresh-before')
  if (props.skeleton) {
    scrollbarRef.value.setScrollTop(0)
  }
  checkAll.value = false;
  isIndeterminate.value = false;
  getEmailList(true).then(ok => {
    if (ok) emit('refresh-success')
  }).catch(() => {})
}

function refreshList() {
  checkAll.value = false;
  isIndeterminate.value = false;
  getEmailList(true);
}

function loadData() {
  getEmailList()
}


function escapeHtml(value) {
  return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
}

function renderHighlight(value, field) {
  const text = value == null ? '' : String(value)
  if (!text) return '\u200B'
  const keyword = trimMailSearch(props.highlightText || (field === highlightField.value ? props.searchParams.text : ''))
  if (!keyword) return escapeHtml(text)
  const pattern = new RegExp(keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi')
  let html = ''
  let lastIndex = 0
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0
    html += escapeHtml(text.slice(lastIndex, index))
    html += `<mark class="search-hit">${escapeHtml(match[0])}</mark>`
    lastIndex = index + match[0].length
  }
  html += escapeHtml(text.slice(lastIndex))
  return html
}

</script>
<style lang="scss" scoped>
:deep(.search-hit) {
  background-color: var(--search-hit-background);
  color: inherit;
  padding: 0;
  border-radius: 2px;
}


.email-container {
  display: grid;
  grid-template-rows: auto 1fr;
  padding: 0;
  font-size: 14px;
  color: var(--el-text-color-primary);
  overflow: hidden;
  height: 100%;
}

.scroll {
  margin: 0;
  height: 100%;
  overflow: hidden;

  .virtual {
    will-change: scroll-position;
  }

  .empty {
    display: flex;
    justify-content: center;
    align-items: center;
    height: 100%;
    width: 100%;
  }

  .noLoading {
    display: flex;
    justify-content: center;
    align-items: center;
    padding: 15px 0 0 0;
    color: var(--secondary-text-color);
  }

  .follow-loading {
    height: 60px;
    display: flex;
    justify-content: center;
    align-items: center;
  }

  .loading {
    display: flex;
    justify-content: center;
    align-items: center;
    background: var(--loadding-background);
    height: 100%;
    width: 100%;
    position: absolute;
    z-index: 1;
    top: 0;
    left: 0;
  }

  .loading-show {
    transition: all 200ms ease 200ms;
    opacity: 1;
  }

  .loading-hide {
    pointer-events: none;
    transition: var(--loading-hide-transition);
    opacity: 0;
  }
}

:deep(.email-row) {
  display: flex;
  padding: 8px 0;
  justify-content: space-between;
  box-shadow: var(--header-actions-border);
  cursor: pointer;
  align-items: center;
  position: relative;
  transition: background 0.15s ease-in-out, box-shadow 0.15s ease-in-out;
  height: 48px;
  @media (max-width: 1366px) {
    height: 83px;
  }

  @media (pointer: coarse) {
    /* 触屏 */
    user-select: none;
  }
  &.all-email {
    height: 65px;
    @media (max-width: 1366px) {
      height: 132px;
    }
  }
  .user-info {
    display: flex;
    flex-wrap: wrap;
    column-gap: 10px;
    margin-top: 5px;
    margin-bottom: 2px;
    color: var(--email-scroll-content-color);
    @media (max-width: 1366px) {
      flex-direction: column;
    }

    .user, .account {
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
      transition: all 300ms;
      line-height: 12px;
      max-width: 300px;
      min-width: 0;

      @media (max-width: 1223px) {
        max-width: 280px;
      }

      span:first-child {
        position: relative;
      }

      span:last-child {
        margin-left: 5px;
        position: relative;
        bottom: 5px;
      }
    }
  }

  .checkbox {
    display: flex;
    padding-left: 15px;
    padding-right: 20px;
    justify-content: center;
  }

  .all-email-checkbox {
    display: flex;
    padding-left: 15px;
    padding-right: 20px;
    justify-content: center;
    @media (min-width: 1367px) {
      justify-content: start;
      height: 100%;
      align-self: start;
      padding-bottom: 30px;
    }
  }

  .title-column {
    @media (max-width: 1366px) {
      grid-template-columns: 1fr !important;
      gap: 4px !important;
    }
  }

  .title {
    flex: 1;
    display: grid;
    grid-template-columns: 240px 1fr;
    @media (max-width: 1366px) {
      padding-right: 15px;
    }
    @media (max-width: 1366px) {
      grid-template-columns: 1fr;
      gap: 4px;
    }

    .email-sender {
      color: var(--el-text-color-primary);
      display: grid;
      grid-template-columns: auto 1fr auto;

      .email-status {
        display: flex;
        flex-direction: column;
        align-content: center;
        @media (max-width: 1366px) {
          flex-direction: row;
          gap: 5px;
        }
      }

      .name {
        display: grid;
        gap: 5px;
        grid-template-columns: auto 1fr;

        > span:last-child {
          display: flex;
          align-items: center;
        }

        @media (min-width: 1366px) {
          grid-template-columns: 1fr;
          > span:last-child {
            display: none;
          }
        }

        > span:first-child {
          overflow: hidden;
          white-space: nowrap;
          text-overflow: ellipsis;
        }

        .name-skeleton {
          width: 150px;
          height: 1rem;
          @media (max-width: 767px) {
            width: 130px;
          }
        }
      }

      .phone-time {
        font-weight: normal;
        font-size: 12px;
        @media (min-width: 1367px) {
          display: none;
        }
      }
    }

    .email-text-skeleton {
      .text-skeleton-one {
        width: 80%;
        height: 16px;
        @media (max-width: 1366px) {
          width: 40%;
        }
        @media (max-width: 767px) {
          width: 70%;
        }
      }

      .text-skeleton-two {
        width: min(300px, 100%);
        height: 16px;
        @media (min-width: 1367px) {
          display: none;
        }
        @media (max-width: 1366px) {
          width: 100%;
        }
      }
    }

    .email-text {
      display: grid;
      grid-template-columns: auto 1fr;
      @media (max-width: 1366px) {
        grid-template-columns: 1fr;
      }

      .email-subject {
        display: flex;
        align-items: center;
        gap: 6px;
        overflow: hidden;
        white-space: nowrap;
        min-width: 0;
        @media (min-width: 1367px) {
          padding-left: 5px;
        }
      }

      .code-tag {
        flex: 0 0 auto;
        max-width: 170px;
        height: 20px;
        line-height: 20px;
        font-size: 14px;
        color: var(--el-text-color-primary);
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
        cursor: pointer;
      }

      .subject-text {
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
        min-width: 0;
      }

      .email-content {
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
        padding-left: 10px;
        color: var(--email-scroll-content-color);
        @media (max-width: 1366px) {
          padding-left: 0;
          margin-top: 0;
        }
      }
    }
  }


  .email-right {
    text-align: right;
    font-size: 12px;
    white-space: nowrap;
    display: flex;
    padding-left: 15px;
    align-items: center;
    @media (max-width: 1366px) {
      display: none;
    }
  }

  .email-right-skeleton {
    @media (max-width: 1366px) {
      display: none;
    }
  }

  &:hover {
    background-color: var(--email-hover-background);
    z-index: 0;
  }

  &.right-checked,
  &.right-checked:hover {
    background-color: var(--email-right-click-background);
  }

  &[data-checked="true"],
  &[data-checked="true"]:hover,
  &.right-checked[data-checked="true"],
  &.right-checked[data-checked="true"]:hover {
    background-color: var(--email-hover-background);
  }
}


.phone-star {
  display: none;
}

.pc-star {
  display: flex;
  width: 40px;
}

@media (max-width: 1366px) {
  .pc-star {
    display: none;
  }
  .phone-star {
    display: block;
    align-self: end;
    padding-right: 16px;
    padding-top: 8px;
  }
  .star-pd {
    padding-top: 6px !important;
  }
}

.email-time {
  padding-right: v-bind(timePaddingRight);
}

:deep(.el-scrollbar__view) {
  height: 100%;
}

.header-actions {
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: 15px;
  padding: 3px 15px;
  box-shadow: var(--header-actions-border);

  .header-left {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    position: relative;
    column-gap: 20px;
    row-gap: 8px;
    padding-left: 2px;
    color: var(--el-text-color-primary);;
  }

  .header-right {
    display: grid;
    grid-template-columns: auto auto;
    align-items: start;
    height: 100%;
    color: var(--el-text-color-primary);;

    .trash-cleanup-hint {
      margin-top: 6px;

      @media (width < 390px) {
        &.has-selection {
          display: none;
        }
      }

      &:has(+ .email-count) {
        margin-right: 15px;

        @media (min-width: 1367px) {
          margin-right: 20px;
        }
      }
    }

    .email-count {
      white-space: nowrap;
      margin-top: 6px;
    }
  }

  .icon {
    font-size: 18px;
    cursor: pointer;
  }

  .reload {
    margin-left: 2px;
  }

  .more-icon {
    margin-top: 8px;
    margin-left: 15px;
  }
}

.del-status {
  color: var(--el-color-info);
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
  bottom: 1px;
}



.right-dropdown-item {
  display: flex;
  gap: 10px;
}

:deep(.el-dropdown-menu__item:last-child) {
  padding-bottom: 10px;
}

:deep(.el-dropdown-menu__item:first-child) {
  padding-top: 10px;
}

:deep(.el-dropdown-menu__item) {
  padding-right: 14px;
  padding-left: 14px;
}

.unread {
  height: 6px;
  width: 6px;
  background: var(--el-color-primary);
  margin-bottom: 2px;
  margin-right: 5px;
  border-radius: 50%;
  display: inline-block;
  justify-content: center;
}

ul {
  list-style: none;
  padding: 0;
  margin: 0;
}

.rc-dialog-list {
  max-height: 280px;
  overflow-y: auto;
}

.rc-dialog-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  cursor: pointer;
  border-radius: 6px;
  &:hover {
    background: var(--el-fill-color-light);
  }
}

.rc-dialog-empty {
  text-align: center;
  color: var(--el-text-color-secondary);
  padding: 16px 0;
  font-size: 13px;
}

.rc-dialog-footer {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--el-border-color-lighter);
  display: flex;
  justify-content: center;
}

.batch-mode-switch {
  display: flex;
  gap: 0;
  margin-bottom: 12px;
  border-radius: 6px;
  overflow: hidden;
  border: 1px solid var(--el-border-color);
  span {
    flex: 1;
    text-align: center;
    padding: 6px 0;
    cursor: pointer;
    font-size: 13px;
    transition: all 0.2s;
    background: var(--el-fill-color-blank);
    color: var(--el-text-color-regular);
    &:hover {
      background: var(--el-fill-color-light);
    }
    &.active {
      background: var(--el-color-primary);
      color: #fff;
    }
  }
}

.rc-tag-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.rc-tag-list .el-check-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 1px solid;
  border-radius: 4px;
  padding: 4px 10px;
}

.tag-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  display: inline-block;
  flex-shrink: 0;
}

.mail-action {
  background: transparent;
  border: 0;
  color: inherit;
  padding: 0;
  display: inline-flex;
  align-items: center;
}
</style>
