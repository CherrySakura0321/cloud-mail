<template>
  <el-alert v-if="agent.site" type="warning" :closable="false" :title="tr('agent.siteWarning')" />
  <p v-if="agent.site">{{ tr('agent.sender') }}　{{ options[0]?.email }}</p>
  <template v-else>
    <el-checkbox-group v-model="grant.accounts">
      <el-checkbox v-for="a in options" :key="a.id" :value="a.id">{{ a.email }}</el-checkbox>
    </el-checkbox-group>
    <el-radio-group v-model="grant.readonly">
      <el-radio :value="true">{{ tr('agent.read') }}</el-radio>
      <el-radio :value="false">{{ tr('agent.write') }}</el-radio>
    </el-radio-group>
  </template>
</template>
<script setup>
import { useI18n } from 'vue-i18n'
const { t: tr } = useI18n()
import { computed } from 'vue'
const props = defineProps({ agent: Object, accounts: Array })
const grant = defineModel()
const options = computed(() => props.accounts.filter((a) => props.agent.accounts.includes(a.id)))
</script>
