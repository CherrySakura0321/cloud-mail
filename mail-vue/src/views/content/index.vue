<template>
  <div class="box">
    <div class="header-actions">
      <Icon class="icon" icon="material-symbols-light:arrow-back-ios-new" width="20" height="20" @click="handleBack"/>
      <template v-if="messageReady">
      <Icon v-perm="allMail ? 'all-email:delete' : 'email:delete'" class="icon" icon="uiw:delete" width="16" height="16" @click="handleDelete"/>
      <ActionTip v-if="isTrash" :label="t('restoreMail')">
        <button class="mail-action icon" type="button" :aria-label="t('restoreMail')" @click="handleRestore">
          <Icon icon="carbon:reset-alt" width="20" height="20" />
        </button>
      </ActionTip>
      <ActionTip v-if="!allMail && email.type === 0" :label="t(readLabel)">
        <button class="mail-action icon" type="button" :aria-label="t(readLabel)" :disabled="markingRead" @click="toggleUnread">
          <Icon :icon="email.unread === EmailUnreadEnum.UNREAD ? 'fluent:mail-read-20-regular' : 'fluent:mail-unread-20-regular'"
                width="20" height="20" />
        </button>
      </ActionTip>
      <span class="star" v-if="!allMail">
        <Icon class="icon" @click="changeStar" v-if="email.isStar" icon="fluent-color:star-16" width="20" height="20"/>
        <Icon class="icon" @click="changeStar" v-else icon="solar:star-line-duotone" width="18.5" height="18.5"/>
      </span>
      <Icon class="icon" v-if="!allMail && !isTrash" v-perm="'email:send'"  @click="openReply" icon="fluent-mdl2:reply" width="19" height="19" />
      <Icon class="icon" v-if="!allMail && !isTrash" v-perm="'email:send'"  @click="openForward" icon="iconoir:arrow-up-right" width="20" height="20" />
      <el-popover v-if="!allMail && !isTrash && (hasPerm('ai:use') || hasPerm('ai:classify') || hasPerm('ai:tag'))" placement="bottom" trigger="click" :width="120" v-model:visible="aiPopoverVisible">
        <template #reference>
          <button type="button" class="mail-action icon" :aria-label="t('aiActions')">
            <Icon icon="fluent:brain-sparkle-24-regular" width="20" height="20" aria-hidden="true" />
          </button>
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
                  <span v-if="senderName" class="send-name-title">{{ senderName }}</span>
                  <span class="send-email">{{ senderName ? '<' + email.sendEmail + '>' : email.sendEmail }}</span>
                  <span class="sent-via" v-if="sentViaEmail">
                    <el-tooltip effect="dark" :content="$t('sentVia', { email: sentViaEmail })">
                      <span>
                        <el-tag size="small" disable-transitions>{{ $t('sentViaTag') }}</el-tag>
                      </span>
                    </el-tooltip>
                  </span>
                </div>
              </div>
              <div class="receive">
                <span class="source">{{$t('recipient')}}</span>
                <span class="receive-email">
                  <template v-for="(item, index) in toRecipients" :key="index">{{ index ? ', ' : '' }}<span v-if="item.name" class="recipient-name">{{ item.name + ' ' }}</span>{{ item.address }}</template>
                </span>
              </div>
              <div class="receive" v-if="ccText"><span class="source">{{$t('cc')}}</span><span class="receive-email">{{ ccText }}</span></div>
              <div class="receive" v-if="bccText"><span class="source">{{$t('bcc')}}</span><span class="receive-email">{{ bccText }}</span></div>
              <div class="date">
                <div>{{ formatDetailDate(email.createTime) }}</div>
              </div>
              <!-- Folder & Tags display with manual actions -->
              <div v-if="!allMail" class="email-folder-tags">
                <span v-if="isTrash && currentFolder" class="folder-badge">
                  <Icon :icon="currentFolder.icon || 'mdi:folder-outline'" width="14" height="14" />
                  {{ currentFolder.name }}
                </span>
                <FolderMenu v-if="!isTrash" :folders="folderList" :current-id="email.folderId"
                            :email-ids="[email.emailId]" :moving="organizing" @move="handleMoveToFolder">
                  <button class="folder-badge mail-action" type="button" :aria-label="t('moveToFolder')">
                    <Icon :icon="currentFolder?.icon || 'mdi:folder-outline'" width="14" height="14" />
                    {{ currentFolder?.name || t('moveToFolder') }}
                  </button>
                </FolderMenu>
                <span class="tag-badge" v-for="tg in (email.tagList || [])" :key="tg.tagId"
                      :style="{borderColor: tg.tagColor, color: tg.tagColor}">
                  {{tg.tagName}}
                  <Icon v-if="!isTrash" class="tag-remove-icon" icon="mdi:close-circle" width="12" height="12"
                        @click.stop="handleRemoveTag(tg)" />
                </span>
                <span v-if="!isTrash" class="tag-badge tag-badge-add" @click="showTagDialog = true">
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
import {ElMessage} from 'element-plus'
import {emailDelete, emailRead, trashDelete} from "@/request/email.js";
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
import { recipients } from '@/utils/mail-recipients.js';
import { useMailActions } from '@/composables/useMailActions.js';
import ActionTip from '@/components/email-scroll/action-tip.vue';
import FolderMenu from '@/components/email-scroll/folder-menu.vue';

const { t } = useI18n()

const uiStore = useUiStore();
const settingStore = useSettingStore();
const accountStore = useAccountStore();
const emailStore = useEmailStore();
const { changeMail, restoreMail, readState, setReadState } = useMailActions();
const changingStar = ref(false);
const router = useRouter()
const route = useRoute()
const isTrash = computed(() => route.params.mailbox === 'trash')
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
  emailId: 0, attList: [], content: '', text: '', recipient: '[]',
})

const markingRead = computed(() => emailStore.pendingReads.has(email.value.emailId))
const readLabel = computed(() => readState(email.value) === EmailUnreadEnum.UNREAD ? 'markAsRead' : 'markAsUnread')
const senderName = computed(() => email.value.name?.trim())
const toRecipients = computed(() => recipients(email.value))
const ccText = computed(() => formateReceive(email.value.cc))
const bccText = computed(() => email.value.type === 1 ? formateReceive(email.value.bcc) : '')

const sentViaEmail = computed(() => {
  const raw = String(email.value?.senderEmail || '').trim()
  if (!raw) return ''
  const matched = raw.match(/<([^>]+)>/)
  const address = (matched ? matched[1] : raw).trim()
  if (!address || address.toLowerCase() === String(email.value.sendEmail || '').trim().toLowerCase()) return ''
  return address
})

watch(() => accountStore.currentAccountId, (id, previous) => {
  if (previous && id && route.name === 'content' && ['inbox', 'sent'].includes(route.params.mailbox)) handleBack()
})

watch(() => [route.params.mailbox, route.params.emailId], async ([mailbox, id]) => {
  const request = ++detailRequest
  emailStore.contentData.email = null
  aiDialogVisible.value = false
  detailLoading.value = Boolean(id)
  if (!id) return
  try {
    const row = await emailStore.loadDetail(Number(id), mailbox === 'all-mail', mailbox)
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


watch(() => emailStore.contentData.email, message => {
  if (allMail.value || message?.type !== 0 || message.unread !== EmailUnreadEnum.UNREAD) return
  void setRead(message, EmailUnreadEnum.READ)
}, { flush: 'post' })

function setRead(message, unread) {
  return setReadState([message.emailId], unread, emailRead)
}

function toggleUnread() {
  const unread = readState(email.value) === EmailUnreadEnum.UNREAD ? EmailUnreadEnum.READ : EmailUnreadEnum.UNREAD
  return setRead(email.value, unread)
}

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
  if (showPreview.value || aiDialogVisible.value || showTagDialog.value) return;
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

async function changeStar() {
  if (changingStar.value) return
  const message = email.value
  const star = message.isStar ? 0 : 1
  changingStar.value = true
  try {
    await (star ? starAdd(message.emailId) : starCancel(message.emailId))
    emailStore.updateMessages([message.emailId], row => { row.isStar = star })
    if (star) {
      emailStore.addStarEmailId = message.emailId
      if (!isTrash.value) emailStore.starScroll?.refreshList()
    } else {
      emailStore.cancelStarEmailId = message.emailId
      emailStore.starScroll?.deleteEmail([message.emailId])
    }
  } catch {} finally {
    changingStar.value = false
  }
}

function handleBack() {
  if (route.query.folder) return router.replace({name: 'email-folder', params: {folderId: route.query.folder}})
  if (route.query.tag) return router.replace({name: 'email-tag', params: {tagId: route.query.tag}})
  const routes = { inbox: 'email', sent: 'send', starred: 'star', trash: 'trash', 'all-mail': 'all-email' }
  const name = routes[route.params.mailbox] ?? 'email'
  return router.replace({name: router.hasRoute(name) ? name : 'email'})
}

async function handleDelete() {
  const id = email.value.emailId
  try {
    const removed = allMail.value
      ? await changeMail('physics', [id], ids => allEmailDelete(ids[0]), 'delEmailConfirm')
      : isTrash.value ? await changeMail('trashDelete', [id], trashDelete, 'delEmailConfirm')
      : await changeMail('move', [id], emailDelete, 'moveToTrashConfirm')
    if (removed && email.value.emailId === id) handleBack()
  } catch {}
}

async function handleRestore() {
  const id = email.value.emailId
  try {
    if (await restoreMail([id]) && email.value.emailId === id) handleBack()
  } catch {}
}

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

function handleMoveToFolder(folderId) {
  return organize(async id => {
    await emailStore.moveMessages([id], folderId)
    ElMessage.success(t('folderUpdated'))
  })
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
    emailStore.mailChange = { action: 'moveToFolder', ids: [id], folderId: result.folder.folderId }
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


.mail-action {
  background: transparent;
  border: 0;
  color: inherit;
  display: inline-flex;
  padding: 0;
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

      .send-name-title,
      .recipient-name {
        color: var(--el-text-color-primary);
        font-weight: normal;
      }

      .receive {
        .receive-email {
          max-width: 700px;
          word-break: break-word;
        }
        > span:nth-child(2) {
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
