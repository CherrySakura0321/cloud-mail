<template>
  <emailScroll ref="scroll"
               :search-params="search.searchParams"
               :allow-star="false"
               :getEmailList="getEmailList"
               :emailDelete="emailDelete"
               :star-add="starAdd"
               :star-cancel="starCancel"
               @jump="jumpContent"
               actionLeft="6px"
               :show-account-icon="false"
               :show-first-loading="false"
               :showStar="false"
               @delete-draft="deleteDraft"
               :type="'draft'"
  >
    <template #name="props">
      <span v-if="props.email.receiveEmail?.length || (search.searchParams.text && ['sender', 'senderAddress'].includes(search.searchParams.type))"
            class="send-email" v-html="props.email.nameHtml"></span>
      <span v-else class="send-email">({{ $t('noRecipient') }})</span>
    </template>
    <template #subject="props">
      <el-tag v-if="props.email.cloud" size="small">{{ $t('agent.cloud') }}</el-tag>
      <span v-if="props.email.subject" v-html="props.email.subjectHtml"></span>
      <span v-else>({{ $t('noSubject') }})</span>
    </template>
  </emailScroll>
</template>

<script setup>
import http from '@/axios'
import emailScroll from "@/components/email-scroll/index.vue"
import {emailDelete} from "@/request/email.js";
import {starAdd, starCancel} from "@/request/star.js";
import {defineOptions, ref, watch, toRaw} from "vue";
import {useUiStore} from "@/store/ui.js";
import {useEmailStore} from '@/store/email.js'
import {userDraftStore} from "@/store/draft.js";
import db from "@/db/db.js"
import {callWriter} from "@/utils/writer-utils.js";

defineOptions({
  name: 'draft'
})

const draftStore = userDraftStore();
const search = useEmailStore().mailboxSearch('draft')
const uiStore = useUiStore();
const scroll = ref({})

watch(() => draftStore.setDraft, async () => {

  const draft = toRaw(draftStore.setDraft)
  const draftId = draft.draftId
  const attachments = toRaw(draftStore.setDraft.attachments)

  delete draft.draftId
  delete draft.attachments

  if (!draft.content && !draft.subject && !(draft.receiveEmail.length > 0)) {
    await db.value.draft.delete(draftId);
    await db.value.att.delete(draftId);
    draftStore.refreshList++
    return;
  }

  await db.value.draft.update(draftId, draft);
  await db.value.att.update(draftId, {attachments: attachments});
  draftStore.refreshList++
}, {
  deep: true
})

watch([() => draftStore.refreshList, () => search.searchParams], () => {
  scroll.value.refreshList()
})

async function getEmailList() {
  const {type, text, startDate, endDate} = search.searchParams
  const keyword = text.trim().toLowerCase()
  // 草稿和搜索日期均为 UTC，直接按 createTime 索引限定范围。
  const drafts = db.value.draft
  let query
  if (startDate && endDate) query = drafts.where('createTime').between(startDate, endDate, true, true)
  else if (startDate) query = drafts.where('createTime').aboveOrEqual(startDate)
  else if (endDate) query = drafts.where('createTime').belowOrEqual(endDate)
  else query = drafts.orderBy('createTime')

  let match = () => true
  if (keyword) {
    const matches = value => String(value ?? '').toLowerCase().includes(keyword)
    match = draft => {
      switch (type) {
        case 'sender': return matches(draft.name)
        case 'senderAddress': return matches(draft.sendEmail)
        case 'recipientAddress': return draft.receiveEmail?.some(matches) ?? false
        case 'content': {
          if (draft.text || !draft.content) return matches(draft.text)
          const template = document.createElement('template')
          template.innerHTML = draft.content
          return matches(template.content.textContent)
        }
        default: return matches(draft.subject)
      }
    }
    query = query.filter(match)
  }
  const list = await query.reverse().toArray()
  const remote = await http.post('/agent/draft',{action:'list'}).catch(()=>[])
  for (const d of remote) {
    if ((startDate && d.createTime<startDate) || (endDate && d.createTime>endDate) || !match(d)) continue
    list.push({...d, draftId: d.id+':'+d.revision, cloud:true})
  }
  list.sort((a,b)=>String(b.createTime).localeCompare(String(a.createTime)))
  return {list, total: list.length}
}

async function deleteDraft(draftIds) {
  for (const key of draftIds.filter(k=>typeof k==='string' && k.includes(':'))) {
    const [id,revision]=key.split(':')
    await http.post('/agent/draft',{action:'delete',id,revision:Number(revision)})
  }
  await db.value.draft.bulkDelete(draftIds.filter(k=>typeof k!=='string'||!k.includes(':')));
  draftStore.refreshList++
}

async function jumpContent(email) {
  const database = db.value
  if(email.cloud){
    const d=await http.post('/agent/draft',{action:'read',id:email.id})
    if(db.value===database)callWriter(uiStore,'openDraft',{...d,draftId:d.id,cloud:true,sendType:'',emailId:0})
    return
  }
  const att = await database.att.get(email.draftId)
  if (db.value === database) callWriter(uiStore, 'openDraft', { ...email, attachments: att?.attachments ?? [] })
}

</script>
<style>
.send-email {
  font-weight: normal;
}
</style>
