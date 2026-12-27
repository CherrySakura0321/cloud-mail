<template>
  <emailScroll type="star" ref="scroll"
               :allow-star="false"
               :search-params="search.searchParams"
               :email-read="emailRead"
               show-unread
               :cancel-success="cancelStar"
               :getEmailList="getEmailList"
               :emailDelete="emailDelete"
               :star-add="starAdd"
               :star-cancel="starCancel"
               @jump="jumpContent"
               actionLeft="6px"
               :show-account-icon="false"
  />
</template>

<script setup>
import emailScroll from "@/components/email-scroll/index.vue"
import {emailDelete, emailRead} from "@/request/email.js";
import {starAdd, starCancel, starList} from "@/request/star.js";
import {useEmailStore} from "@/store/email.js";
import {defineOptions, onMounted, ref, watch} from "vue";
import router from "@/router/index.js";

defineOptions({
  name: 'star'
})

const scroll = ref({})
const emailStore = useEmailStore();
const search = emailStore.mailboxSearch('star')
watch(() => search.searchParams, () => scroll.value?.refreshList())

function jumpContent(email) {
  router.push({name: 'content', params: {mailbox: 'starred', emailId: email.emailId}})
}

function getEmailList(emailId, size) {
  return starList(emailId, size, 0, search.searchParams)
}

function cancelStar(email) {
  emailStore.cancelStarEmailId = email.emailId
  scroll.value.deleteEmail([email.emailId])
}

onMounted(() => {
  emailStore.starScroll = scroll
})

</script>
