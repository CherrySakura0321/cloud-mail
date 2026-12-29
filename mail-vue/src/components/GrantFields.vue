<template>
 <el-alert v-if="agent.site" type="warning" :closable="false" title="此客户端能查看全站邮件、删除用户和修改系统设置，执行前不会再询问你。"/>
 <p v-if="agent.site">默认发件地址　{{ options[0]?.email }}</p>
 <template v-else>
  <el-checkbox-group v-model="grant.accounts">
   <el-checkbox v-for="a in options" :key="a.id" :value="a.id">{{ a.email }}</el-checkbox>
  </el-checkbox-group>
  <el-radio-group v-model="grant.readonly">
   <el-radio :value="true">只读</el-radio>
   <el-radio :value="false">收发和整理</el-radio>
  </el-radio-group>
 </template>
</template>
<script setup>
import {computed} from 'vue'
const props=defineProps({agent:Object,accounts:Array})
const grant=defineModel()
const options=computed(()=>props.accounts.filter(a=>props.agent.accounts.includes(a.id)))
</script>
