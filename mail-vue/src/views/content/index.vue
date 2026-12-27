<template>
  <div class="box">
    <div class="header-actions">
      <Icon class="icon" icon="material-symbols-light:arrow-back-ios-new" width="20" height="20" @click="handleBack"/>
      <template v-if="messageReady">
      <Icon v-perm="allMail ? 'all-email:delete' : 'email:delete'" class="icon" icon="uiw:delete" width="16" height="16" @click="handleDelete"/>
      <span class="star" v-if="!allMail">
        <Icon class="icon" @click="changeStar" v-if="email.isStar" icon="fluent-color:star-16" width="20" height="20"/>
        <Icon class="icon" @click="changeStar" v-else icon="solar:star-line-duotone" width="18.5" height="18.5"/>
      </span>
      <Icon class="icon" v-if="!allMail" v-perm="'email:send'"  @click="openReply" icon="fluent-mdl2:reply" width="19" height="19" />
      <Icon class="icon" v-if="!allMail" v-perm="'email:send'"  @click="openForward" icon="iconoir:arrow-up-right" width="20" height="20" />
      <el-popover v-if="!allMail && (hasPerm('ai:use') || hasPerm('ai:classify') || hasPerm('ai:tag'))" placement="bottom" trigger="click" :width="120" v-model:visible="aiPopoverVisible">
        <template #reference>
          <Icon class="icon" icon="fluent:brain-sparkle-24-regular" width="20" height="20" />
        </template>
        <div class="ai-action-list">
          <div class="ai-action-item" v-perm="'ai:use'" @click="triggerAiAction('translate')">{{ $t('aiTranslate') }}</div>
          <div class="ai-action-item" v-perm="'ai:use'" @click="triggerAiAction('summarize')">{{ $t('aiSummarize') }}</div>
          <div class="ai-action-item" v-perm="['ai:use']" v-if="hasPerm('email:send')" @click="triggerAiAction('reply')">{{ $t('aiReply') }}</div>
          <div class="ai-action-item" v-perm="'ai:classify'" @click="handleAiClassify">{{ $t('aiClassify') }}</div>
          <div class="ai-action-item" v-perm="'ai:tag'" @click="handleAiTag">{{ $t('aiTagEmail') }}</div>
        </div>
      </el-popover>
      </template>
    </div>
    <div v-if="detailLoading" v-loading="true" class="container">{{ $t('loadingMessage') }}</div>
    <div v-else-if="!messageReady" class="container">{{ $t('noMessagesFound') }}</div>
    <el-scrollbar v-else class="scrollbar">
      <div class="container">
        <div class="email-title">
          {{ email.subject }}
        </div>
        <div class="content">
          <div class="email-info">
            <div class="address-meta">
              <div class="send"><span class="send-source">{{$t('from')}}</span>
                <div class="send-name" ref="sendNameRef" :class="{ 'is-wrapped': senderWrapped }">
                  <span class="send-name-title">{{ email.name }}</span>
                  <span class="send-email"><{{ email.sendEmail }}></span>
                  <span class="sent-via" v-if="sentViaEmail">
                    <el-tooltip effect="dark" :content="$t('sentVia', { email: sentViaEmail })">
                      <span>
                        <el-tag size="small" disable-transitions>{{ $t('sentViaTag') }}</el-tag>
                      </span>
                    </el-tooltip>
                  </span>
                </div>
              </div>
              <div class="receive"><span class="source">{{$t('recipient')}}</span><span class="receive-email">{{  formateReceive(email.recipient) }}</span></div>
              <div class="receive" v-if="ccText"><span class="source">{{$t('cc')}}</span><span class="receive-email">{{ ccText }}</span></div>
              <div class="date">
                <div>{{ formatDetailDate(email.createTime) }}</div>
              </div>
              <!-- Folder & Tags display with manual actions -->
              <div v-if="!allMail" class="email-folder-tags">
                <template v-if="currentFolder">
                  <span class="folder-badge" @click="showFolderDialog = true">
                    <Icon :icon="currentFolder.icon || 'mdi:folder-outline'" width="14" height="14" />
                    {{ currentFolder.name }}
                  </span>
                  <Icon class="tag-remove-icon" icon="mdi:close-circle" width="14" height="14"
                        @click="handleRemoveFolder" :title="$t('removeFolder')" />
                </template>
                <span class="folder-badge folder-badge-add" v-else @click="showFolderDialog = true">
                  <Icon icon="mdi:folder-plus-outline" width="14" height="14" />
                  {{$t('moveToFolder')}}
                </span>
                <span class="tag-badge" v-for="tg in (email.tagList || [])" :key="tg.tagId"
                      :style="{borderColor: tg.tagColor, color: tg.tagColor}">
                  {{tg.tagName}}
                  <Icon class="tag-remove-icon" icon="mdi:close-circle" width="12" height="12"
                        @click.stop="handleRemoveTag(tg)" />
                </span>
                <span class="tag-badge tag-badge-add" @click="showTagDialog = true">
                  <Icon icon="mdi:tag-plus-outline" width="14" height="14" />
                  {{$t('addTag')}}
                </span>
              </div>
            </div>
            <el-alert v-if="email.status === 3" :closable="false" :title="toMessage(email.message)" class="email-msg" type="error" show-icon />
            <el-alert v-if="email.status === 4" :closable="false" :title="$t('complained')" class="email-msg" type="warning" show-icon />
            <el-alert v-if="email.status === 5" :closable="false" :title="$t('delayed')" class="email-msg" type="warning" show-icon />
          </div>
          <el-scrollbar class="htm-scrollbar" :class="!email.attList?.length ? 'bottom-distance' : ''">
            <ShadowHtml class="shadow-html" :html="formatImage(email.content)" v-if="email.content" />
            <pre v-else class="email-text" >{{email.text}}</pre>
          </el-scrollbar>
          <div class="att" v-if="email.attList?.length > 0">
            <div class="att-title">
              <span>{{$t('attachments')}}</span>
              <span>{{$t('attCount',{total: email.attList.length})}}</span>
            </div>
            <div class="att-box">

              <div class="att-item" v-for="att in email.attList" :key="att.attId">
                <div class="att-icon" @click="showImage(att.key)">
                  <Icon v-bind="getIconByName(att.filename)" />
                </div>
                <div class="att-name" @click="showImage(att.key)">
                  {{ att.filename }}
                </div>
                <div class="att-size">{{ formatBytes(att.size) }}</div>
                <div class="opt-icon att-icon">
                  <Icon v-if="isImage(att.filename)" icon="hugeicons:view" width="22" height="22" @click="showImage(att.key)"/>
                  <a :href="cvtR2Url(att.key)" download>
                    <Icon icon="system-uicons:push-down" width="22" height="22"/>
                  </a>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </el-scrollbar>
    <el-image-viewer
        v-if="showPreview"
        :url-list="srcList"
        show-progress
        @close="showPreview = false"
    />
    <AiDialog
      v-model="aiDialogVisible"
      :action="aiAction"
      :content="aiContent"
      :subject="email.subject"
      :metadata="aiMetadata"
      :show-insert="aiAction === 'reply'"
      @insert="handleAiInsert"
    />

    <!-- Manual folder select dialog -->
    <el-dialog v-model="showFolderDialog" :title="$t('selectFolder')" width="360px" append-to-body>
      <div class="folder-select-list">
        <div class="folder-select-item" v-for="f in folderList" :key="f.folderId"
             :class="{active: email.folderId === f.folderId}" @click="handleMoveToFolder(f)">
          <Icon :icon="f.icon || 'mdi:folder-outline'" width="18" height="18" />
          <span>{{f.name}}</span>
          <Icon v-if="email.folderId === f.folderId" icon="mdi:check" width="16" height="16" style="margin-left:auto;color:var(--el-color-primary)" />
        </div>
        <div v-if="folderList.length === 0" class="empty-hint">{{$t('noFolder')}}</div>
      </div>
    </el-dialog>

    <!-- Manual tag select dialog -->
    <el-dialog v-model="showTagDialog" :title="$t('selectTags')" width="360px" append-to-body>
      <div class="tag-select-list">
        <el-check-tag v-for="tg in tagList" :key="tg.tagId"
                      :checked="isTagChecked(tg.tagId)"
                      @change="handleToggleTag(tg)"
                      :style="{borderColor: tg.color}">
          <span class="tag-dot" :style="{background: tg.color}"></span>
          {{tg.name}}
        </el-check-tag>
        <div v-if="tagList.length === 0" class="empty-hint">{{$t('noTags')}}</div>
      </div>
    </el-dialog>
  </div>
</template>
<script setup>
import ShadowHtml from '@/components/shadow-html/index.vue'
import AiDialog from '@/components/ai-dialog/index.vue'
import {computed, reactive, ref, watch, onMounted, onUnmounted} from "vue";
import {useRoute, useRouter} from 'vue-router'
import {ElMessage, ElMessageBox} from 'element-plus'
import {emailDelete, emailRead} from "@/request/email.js";
import {Icon} from "@iconify/vue";
import {useEmailStore} from "@/store/email.js";
import {useAccountStore} from "@/store/account.js";
import {formatDetailDate} from "@/utils/day.js";
import {starAdd, starCancel} from "@/request/star.js";
import {aiClassify as aiClassifyReq, aiTagEmail as aiTagReq} from "@/request/ai.js";
import {getExtName, formatBytes} from "@/utils/file-utils.js";
import {cvtR2Url,toOssDomain} from "@/utils/convert.js";
import {getIconByName} from "@/utils/icon-utils.js";
import {useFolderStore} from "@/store/folder.js";
import {useTagStore} from "@/store/tag.js";
import {useSettingStore} from "@/store/setting.js";
import {allEmailDelete} from "@/request/all-email.js";
import {useUiStore} from "@/store/ui.js";
import {useI18n} from "vue-i18n";
import {EmailUnreadEnum} from "@/enums/email-enum.js";
import {callWriter} from "@/utils/writer-utils.js";
import { hasPerm } from '@/perm/perm.js';
import { emailTextFromHtml } from '@/utils/email-html.js';

const { t } = useI18n()

const uiStore = useUiStore();
const settingStore = useSettingStore();
const accountStore = useAccountStore();
const emailStore = useEmailStore();
const router = useRouter()
const route = useRoute()
const detailLoading = ref(false)
const allMail = computed(() => route.params.mailbox === 'all-mail')
const messageReady = computed(() => Boolean(emailStore.contentData.email?.emailId))
let detailRequest = 0
const folderStore = useFolderStore()
const tagStore = useTagStore()
const currentFolder = computed(() => folderStore.folders.find(folder => folder.folderId === emailStore.contentData.email?.folderId))
const sendNameRef = ref(null)
const senderWrapped = ref(false)
let senderResizeObserver = null

const showPreview = ref(false)
const srcList = reactive([])
const aiDialogVisible = ref(false)
const aiAction = ref('')
const aiContent = ref('')
const aiMetadata = ref({})


const email = computed(() => emailStore.contentData.email || {
  emailId: 0,
  attList: [],
  content: '',
  text: '',
  recipient: '[]',
})

const ccText = computed(() => formateReceive(email.value.cc))

const sentViaEmail = computed(() => {
  const raw = String(email.value.senderEmail || '').trim()
  if (!raw) return ''
  const matched = raw.match(/<([^>]+)>/)
  const address = (matched ? matched[1] : raw).trim()
  if (!address || address.toLowerCase() === String(email.value.sendEmail || '').trim().toLowerCase()) return ''
  return address
})

watch(() => accountStore.currentAccountId, (id, previous) => {
  if (previous && id && route.name === 'content' && !allMail.value) handleBack()
})

watch(() => [route.params.mailbox, route.params.emailId], async ([mailbox, id]) => {
  const request = ++detailRequest
  emailStore.contentData.email = null
  aiDialogVisible.value = false
  detailLoading.value = Boolean(id)
  if (!id) return
  try {
    const row = await emailStore.loadDetail(Number(id), mailbox === 'all-mail')
    if (request === detailRequest) emailStore.contentData.email = row
  } catch {
    // The request reports its own error; the view keeps the message cleared.
  } finally {
    if (request === detailRequest) detailLoading.value = false
  }
}, { immediate: true })

function contentWidth(el) {
  const range = document.createRange()
  range.selectNodeContents(el)
  const width = range.getBoundingClientRect().width
  range.detach()
  return width
}

function updateSenderWrap() {
  const root = sendNameRef.value
  if (!root) return
  const name = root.querySelector('.send-name-title')
  const mail = root.querySelector('.send-email')
  const tag = root.querySelector('.sent-via')
  if (!name || !mail) {
    senderWrapped.value = false
    return
  }
  const gap = 6
  let need = contentWidth(name) + gap + contentWidth(mail)
  if (tag) need += gap + contentWidth(tag)
  senderWrapped.value = need > root.clientWidth + 0.5
}


watch(() => emailStore.contentData.email, async message => {
  if (allMail.value || !message || message.unread !== EmailUnreadEnum.UNREAD) return
  try {
    await emailRead([message.emailId])
    emailStore.markListRead(message.emailId)
  } catch {
    // A failed update leaves the visible read state unchanged.
  }
}, { flush: 'post' })

watch(sendNameRef, (element, previous) => {
  if (previous) senderResizeObserver?.unobserve(previous)
  if (element) senderResizeObserver?.observe(element)
  updateSenderWrap()
}, { flush: 'post' })

onMounted(() => {
  window.addEventListener('keydown', handleKeyDown)
  senderResizeObserver = new ResizeObserver(updateSenderWrap)
  if (sendNameRef.value) senderResizeObserver.observe(sendNameRef.value)
})

onUnmounted(() => {
  detailRequest++
  window.removeEventListener('keydown', handleKeyDown)
  senderResizeObserver?.disconnect()
})

function handleKeyDown(event) {
  if (event.key !== 'Escape') return;
  if (showPreview.value || aiDialogVisible.value || showFolderDialog.value || showTagDialog.value) return;
  if (document.querySelector('.el-message-box')) return;
  const writeBox = document.querySelector('.write-box');
  if (writeBox && writeBox.offsetParent !== null) return;
  handleBack();
}

function openReply() {
  callWriter(uiStore, 'openReply', email.value)
}

function openForward() {
  callWriter(uiStore, 'openForward', email.value)
}

const aiPopoverVisible = ref(false)

function triggerAiAction(action) {
  aiPopoverVisible.value = false
  handleAiAction(action)
}

function handleAiAction(command) {
  aiAction.value = command
  aiContent.value = email.value.text?.trim() || emailTextFromHtml(email.value.content)
  aiMetadata.value = {
    from: `${email.value.name} <${email.value.sendEmail}>`,
    to: formateReceive(email.value.recipient),
    date: email.value.createTime
  }
  aiDialogVisible.value = true
}

function handleAiInsert(aiContent) {
  if (aiAction.value === 'reply') {
    callWriter(uiStore, 'openReply', email.value, aiContent)
  }
}

function toMessage(message) {
  if (!message) return ''
  try { return JSON.parse(message)?.message ?? '' } catch { return message }
}

function formatImage(content) {
  content = content || '';
  const domain = settingStore.settings.r2Domain;
  return  content.replace(/{{domain}}/g, toOssDomain(domain) + '/');
}

function showImage(key) {
  if (!isImage(key)) return;
  const url = cvtR2Url(key)
  srcList.length = 0
  srcList.push(url)
  showPreview.value = true
}

function isImage(filename) {
  return ['png', 'jpg', 'jpeg', 'bmp', 'gif','jfif'].includes(getExtName(filename))
}

function formateReceive(recipient) {
  if (!recipient) return ''
  try {
    const addresses = typeof recipient === 'string' ? JSON.parse(recipient) : recipient
    return Array.isArray(addresses) ? addresses.map(item => typeof item === 'string' ? item : item?.address).filter(Boolean).join(', ') : ''
  } catch {
    return ''
  }
}

function changeStar() {
  if (email.value.isStar) {
    email.value.isStar = 0;
    starCancel(email.value.emailId).then(() => {
      email.value.isStar = 0;
      emailStore.cancelStarEmailId = email.value.emailId
      setTimeout(() => emailStore.cancelStarEmailId = 0)
      emailStore.starScroll?.deleteEmail([email.value.emailId])
    }).catch((e) => {
      console.error(e)
      email.value.isStar = 1;
    })
  } else {
    email.value.isStar = 1;
    starAdd(email.value.emailId).then(() => {
      email.value.isStar = 1;
      emailStore.addStarEmailId = email.value.emailId
      setTimeout(() => emailStore.addStarEmailId = 0)
      emailStore.starScroll?.addItem(email.value)
    }).catch((e) => {
      console.error(e)
      email.value.isStar = 0;
    })
  }
}

function handleBack() {
  if (router.options.history.state.back) {
    router.back()
    return
  }
  if (route.query.folder) return router.replace({name: 'email-folder', params: {folderId: route.query.folder}})
  if (route.query.tag) return router.replace({name: 'email-tag', params: {tagId: route.query.tag}})
  const routes = { inbox: 'email', sent: 'send', starred: 'star', 'all-mail': 'all-email' }
  const name = routes[route.params.mailbox] ?? 'email'
  return router.replace({name: router.hasRoute(name) ? name : 'email'})
}

async function handleDelete() {
  const id = email.value.emailId
  const global = allMail.value
  try {
    await ElMessageBox.confirm(t('delEmailConfirm'), {
      confirmButtonText: t('confirm'), cancelButtonText: t('cancel'), type: 'warning'
    })
    await (global ? allEmailDelete(id) : emailDelete(id))
    emailStore.deleteIds = [id]
    ElMessage.success(t('delSuccessMsg'))
    if (email.value.emailId === id) handleBack()
  } catch {}
}

const showFolderDialog = ref(false)
const showTagDialog = ref(false)
const folderList = computed(() => folderStore.folders)
const tagList = computed(() => tagStore.tags)
const organizing = ref(false)

function isTagChecked(tagId) {
  return (email.value.tagList ?? []).some(tag => tag.tagId === tagId)
}

async function organize(operation) {
  if (organizing.value || !email.value.emailId) return
  const id = email.value.emailId
  organizing.value = true
  try {
    await operation(id)
  } catch {
    // The API error is shown by the shared request handler.
  } finally {
    organizing.value = false
  }
}

function handleMoveToFolder(folder) {
  return organize(async id => {
    await emailStore.moveMessages([id], folder?.folderId ?? null)
    showFolderDialog.value = false
    ElMessage.success(t('folderUpdated'))
  })
}

function handleRemoveFolder() {
  return handleMoveToFolder(null)
}

function handleToggleTag(tag) {
  return organize(id => emailStore.changeTags([id], [tag], isTagChecked(tag.tagId) ? 'remove' : 'add'))
}

function handleRemoveTag(tag) {
  return organize(id => emailStore.changeTags([id], [tag], 'remove'))
}

function handleAiClassify() {
  aiPopoverVisible.value = false
  return organize(async id => {
    const result = await aiClassifyReq(id)
    emailStore.applyFolder([id], result.folder.folderId)
    await folderStore.refreshFolders()
    ElMessage.success(t('aiClassifySuccess'))
  })
}

function handleAiTag() {
  aiPopoverVisible.value = false
  return organize(async id => {
    const tags = await aiTagReq(id)
    if (!tags?.length) return
    emailStore.applyTags([id], tags, 'add')
    await tagStore.refreshTags()
    ElMessage.success(t('aiTagSuccess'))
  })
}
</script>
<style scoped lang="scss">
.box {
  height: 100%;
  overflow: hidden;
}

.header-actions {
  padding: 9px 15px 9px;
  display: flex;
  align-items: center;
  gap: 20px;
  box-shadow: var(--header-actions-border);
  font-size: 18px;
  .star {
    display: flex;
    align-items: center;
    justify-content: center;
    min-width: 21px;
  }
  .icon {
    cursor: pointer;
  }
}


.scrollbar {
  height: calc(100% - 38px);
  width: 100%;
}

.container {
  font-size: 14px;
  padding-left: 20px;
  padding-right: 20px;
  padding-top: 10px;
  @media (max-width: 1023px) {
    padding-left: 15px;
    padding-right: 15px;
  }

  .email-title {
    font-size: 20px;
    font-weight: bold;
    margin-bottom: 10px;
  }

  .htm-scrollbar {
  }

  .content {
    display: flex;
    flex-direction: column;

    .att {
      margin-top: 30px;
      margin-bottom: 30px;
      border: 1px solid var(--light-border-color);
      padding: 14px;
      border-radius: 6px;
      width: fit-content;
      .att-box {
        min-width: min(410px,calc(100vw - 60px));
        max-width: 600px;
        display: grid;
        gap: 12px;
        grid-template-rows: 1fr;
      }

      .att-title {
        margin-bottom: 8px;
        display: flex;
        justify-content: space-between;
        span:first-child {
          font-weight: bold;
        }
      }

      .att-item {
        cursor: pointer;
        div {
          align-self: center;
        }
        background: var(--light-ill);
        padding: 5px 7px;
        border-radius: 4px;
        align-self: start;
        display: grid;
        grid-template-columns: auto 1fr auto auto;
        .att-icon {
          display: grid;
        }

        .att-size {
          color: var(--secondary-text-color);
        }

        .att-name {
          margin-left: 8px;
          margin-right: 8px;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          word-break: break-all;
        }

        .att-image {
          width: 60px;
          height: 60px;
          object-fit: contain;
        }

        .opt-icon {
          padding-left: 10px;
          color: var(--secondary-text-color);
          align-items: center;
          display: flex;
          gap: 8px;
          cursor: pointer;
          a {
            color: var(--secondary-text-color);
            align-items: center;
            display: flex;
          }
        }
      }
    }

    .email-info {

      border-bottom: 1px solid var(--light-border-color);
      margin-bottom: 20px;
      padding-bottom: 8px;
      @media (max-width: 1024px) {
        margin-bottom: 15px;
      }
      .date {
        color: var(--regular-text-color);
        margin-bottom: 6px;
      }

      .email-msg {
        max-width: 400px;
        width: fit-content;
        margin-bottom: 15px;
      }

      .address-meta {
        display: grid;
        grid-template-columns: max-content minmax(0, 1fr);
        column-gap: 10px;
        row-gap: 6px;
        align-items: baseline;
      }

      .send,
      .receive {
        display: contents;
      }

      .send {
        .send-name {
          color: var(--regular-text-color);
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          column-gap: 6px;

          .send-email {
            max-width: 100%;
            overflow-wrap: anywhere;
          }

          &.is-wrapped {
            .send-name-title {
              order: 1;
            }

            .sent-via {
              order: 2;
            }

            .send-email {
              order: 3;
              flex-basis: 100%;
            }
          }
        }
      }

      .receive {
        .receive-email {
          max-width: 700px;
          word-break: break-word;
        }
        span:nth-child(2) {
          color: var(--regular-text-color);
        }
      }

      .date {
        grid-column: 1 / -1;
      }

      .send-source,
      .source {
        white-space: nowrap;
        font-weight: bold;
        text-align: left;
      }
    }
  }
}

.shadow-html::after  {
  content: "";
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: var(--message-block-color); /* 半透明黑色蒙层 */
  pointer-events: none; /* 不影响点击 */
}

.email-text {
  font-family: inherit;
  white-space: pre-wrap;
  word-break: break-word;
  margin: 0;
}

.bottom-distance {
  margin-bottom: 30px;
}

.ai-action-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ai-action-item {
  padding: 6px 12px;
  cursor: pointer;
  border-radius: 4px;
  font-size: 13px;
  transition: background 0.2s;
  &:hover {
    background: var(--el-fill-color-light);
  }
}

.email-folder-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

.folder-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 4px;
  font-size: 12px;
  background: var(--el-fill-color);
  color: var(--el-text-color-secondary);
  cursor: pointer;
  &:hover {
    background: var(--el-fill-color-dark);
  }
}

.tag-badge {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px 8px;
  border-radius: 4px;
  font-size: 12px;
  border: 1px solid;
}

.tag-remove-icon {
  color: rgba(0,0,0,0.3);
  cursor: pointer;
  vertical-align: middle;
  &:hover {
    color: #f56c6c;
  }
}

.folder-badge-add {
  border: 1px dashed var(--el-border-color);
  color: var(--el-text-color-secondary);
}

.tag-badge-add {
  border: 1px dashed var(--el-border-color) !important;
  color: var(--el-text-color-secondary) !important;
  cursor: pointer;
  &:hover {
    border-color: var(--el-color-primary) !important;
    color: var(--el-color-primary) !important;
  }
}

.folder-select-list, .tag-select-list {
  max-height: 300px;
  overflow-y: auto;
}

.folder-select-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  cursor: pointer;
  border-radius: 6px;
  &:hover {
    background: var(--el-fill-color-light);
  }
  &.active {
    background: var(--el-fill-color);
    font-weight: 500;
  }
}

.tag-select-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.tag-select-list .el-check-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 1px solid;
  border-radius: 4px;
  padding: 4px 10px;
}

.empty-hint {
  text-align: center;
  color: var(--el-text-color-secondary);
  padding: 20px 0;
  font-size: 13px;
}


</style>
