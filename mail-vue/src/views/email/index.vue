<template>
  <emailScroll ref="scroll"
               :cancel-success="cancelStar"
               :star-success="addStar"
               :getEmailList="getEmailList"
               :time-sort="params.timeSort"
               :grouped="isFolderView || isTagView"
               :folder-id="isFolderView ? folderId : undefined"
               :emailDelete="emailDelete"
               :star-add="starAdd"
               :star-cancel="starCancel"
               :email-read="emailRead"
               :show-unread="true"
               :show-account-icon="!isFolderView && !isTagView"
               :search-params="searchParams"
               actionLeft="4px"
               @jump="jumpContent"
               @refresh-success="onRefreshSuccess"
  >
  </emailScroll>
</template>

<script setup>
import {useAccountStore} from "@/store/account.js";
import {useEmailStore} from "@/store/email.js";
import {useSettingStore} from "@/store/setting.js";
import emailScroll from "@/components/email-scroll/index.vue"
import {emailList, emailDelete, emailLatest, emailRead, emailListByFolder, emailListByTag} from "@/request/email.js";
import {starAdd, starCancel} from "@/request/star.js";
import {computed, defineOptions, onBeforeUnmount, onMounted, reactive, ref, watch} from "vue";
import router from "@/router/index.js";
import { useRoute } from 'vue-router'
import { useCurrentFolder } from '@/composables/useCurrentFolder.js'
import {
  inboxWs,
  isAutoRefreshEnabled,
} from "@/websocket/client.js";

defineOptions({
  name: 'email'
})

const route = useRoute();
const emailStore = useEmailStore();
const accountStore = useAccountStore();
const settingStore = useSettingStore();
const scroll = ref({})
const params = reactive({
  timeSort: 0,
})

const viewName = route.name
const isFolderView = viewName === 'email-folder' || viewName === 'folder'
const isTagView = viewName === 'email-tag'
const currentFolder = useCurrentFolder()
const folderId = computed(() => viewName === 'email-folder' ? route.params.folderId : currentFolder.value?.folderId)
const tagId = computed(() => route.params.tagId)
const searchParams = computed(() => {
  if (isFolderView) return emailStore.mailboxSearch('folder:' + folderId.value).searchParams
  if (isTagView) return emailStore.mailboxSearch('tag:' + tagId.value).searchParams
  return emailStore.searchParams
})
let pullTimer = null

onMounted(() => {
  if (viewName !== 'email') return
  emailStore.emailScroll = scroll;
  // 收件箱实时：推送或重连后再拉 emailLatest，不按间隔轮询
  inboxWs.start({
    isEnabled: () => isAutoRefreshEnabled(settingStore.settings.autoRefresh),
    onMessage: onWsMessage,
    onReconnect: () => schedulePullLatest(),
  });
})

onBeforeUnmount(() => {
  if (pullTimer) {
    window.clearTimeout(pullTimer)
    pullTimer = null
  }
  if (viewName === 'email') {
    inboxWs.stop()
    emailStore.emailScroll = null
  }
})

watch(() => accountStore.currentAccountId, () => {
  if (viewName === 'email') scroll.value?.refreshList()
})
watch(folderId, (value, previous) => {
  if (isFolderView && value && !previous) scroll.value?.refreshList()
})
watch(searchParams, () => {
  if (route.name === viewName) scroll.value?.refreshList()
})

watch(() => settingStore.settings.autoRefresh, () => {
  if (viewName === 'email') inboxWs.sync()
})

function onRefreshSuccess() {
  if (viewName === 'email') inboxWs.retryNow()
}

function jumpContent(email) {
  const query = isFolderView ? { folder: folderId.value } : isTagView ? { tag: tagId.value } : {}
  const mailbox = isFolderView ? 'folder' : isTagView ? 'tag' : 'inbox'
  router.push({name: 'content', params: {mailbox, emailId: email.emailId}, query})
}

// 推送到达：非「全部收取」时忽略其它账号的信。
function onWsMessage(event) {
  const allReceive = accountStore.currentAccount.allReceive
  if (!allReceive && event?.accountId != null && Number(event.accountId) !== Number(accountStore.currentAccountId)) {
    return
  }
  schedulePullLatest()
}

// 短时间多条推送合并成一次补拉。
function schedulePullLatest() {
  if (route.name !== viewName || viewName !== 'email') return
  if (pullTimer) {
    window.clearTimeout(pullTimer)
  }
  pullTimer = window.setTimeout(() => {
    pullTimer = null
    void pullLatest()
  }, 150)
}

// 按当前列表最新 id 拉取之后的新邮件并插入。
async function pullLatest() {
  if (viewName !== 'email' || route.name !== 'email') {
    return
  }

  const searchParams = emailStore.searchParams
  if (searchParams.text || searchParams.startDate || searchParams.endDate) {
    return
  }

  if (scroll.value.firstLoad) {
    return
  }

  const latestId = scroll.value.latestEmail?.emailId
  const accountId = accountStore.currentAccountId
  const allReceive = scroll.value.latestEmail?.allReceive

  if (accountId !== scroll.value.latestEmail?.reqAccountId) {
    return
  }

  try {
    const list = await emailLatest(latestId, accountId, allReceive);

    if (accountId !== accountStore.currentAccountId || allReceive !== accountStore.currentAccount.allReceive) {
      return
    }

    if (route.name !== viewName || searchParams !== emailStore.searchParams) return
    for (const message of list) {
      message.reqAccountId = accountId
      message.allReceive = allReceive
      scroll.value?.addItem(message)
    }
  } catch (e) {
    if (e.code === 401 || e.code === 403) {
      settingStore.settings.autoRefresh = 1;
      inboxWs.sync();
    }
    console.error(e)
  }
}

function addStar(email) {
  if (!emailStore.mailboxSearch('star').searchParams.text) emailStore.starScroll?.refreshList()
}

function cancelStar(email) {
  emailStore.starScroll?.deleteEmail([email.emailId])
}

async function getEmailList(emailId, size) {
  const search = { ...searchParams.value, timeSort: params.timeSort }
  if (isFolderView) return folderId.value
      ? emailListByFolder(folderId.value, emailId, size, search) : { list: [], total: 0 }
  if (isTagView) return emailListByTag(tagId.value, emailId, size, search)

  const accountId = accountStore.currentAccountId
  const allReceive = accountStore.currentAccount.allReceive
  const data = await emailList({ accountId, allReceive, emailId, timeSort: params.timeSort, size, type: 0, folderId: 0, full: 0 }, search)
  if (data.latestEmail) {
    data.latestEmail.reqAccountId = accountId
    data.latestEmail.allReceive = allReceive
  }
  return data
}

</script>
<style>
.icon {
  cursor: pointer;
}
</style>
