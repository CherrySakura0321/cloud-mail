<template>
 <section v-if="!site || data.site" class="agent-panel" :class="{consent}">
  <template v-if="consent">
   <h2>连接 Cloud Mail</h2>
   <template v-if="client">
    <strong>{{ client.name }}</strong>
    <p>回调地址　<bdi>{{ client.redirect_uri }}</bdi></p>
    <p>客户端　<bdi>{{ client.client_id }}</bdi></p>
    <el-radio-group v-if="data.site" v-model="manage" @change="choose()">
     <el-radio-button :value="false">个人邮箱</el-radio-button>
     <el-radio-button :value="true">管理全站</el-radio-button>
    </el-radio-group>
    <div class="actions">
     <el-select v-model="active" placeholder="选择智能体" @change="choose">
      <el-option v-for="a in agents" :key="a.id" :label="a.name" :value="a.id"/>
     </el-select>
     <el-button @click="start">新建智能体</el-button>
    </div>
    <GrantFields v-if="agent" v-model="grant" :agent="agent" :accounts="data.accounts"/>
    <div class="actions">
     <el-button @click="approve(false)" :disabled="busy">取消</el-button>
     <el-button type="primary" @click="approve(true)" :loading="busy" :disabled="!grant.accounts.length">允许连接</el-button>
    </div>
   </template>
   <p v-else>{{ error }}</p>
  </template>
  <template v-else>
   <div class="actions"><strong class="heading">AI 智能体</strong>
    <el-button type="primary" @click="start">新建智能体</el-button>
    <el-button text @click="history(false)">{{ site ? '全站记录' : '操作记录' }}</el-button>
   </div>
   <div class="actions"><code>{{ data.endpoint }}</code><el-button link type="primary" @click="copy(data.endpoint)">复制 MCP 地址</el-button></div>
   <el-collapse v-model="expanded" accordion>
    <el-collapse-item v-for="a in agents" :key="a.id" :name="a.id">
     <template #title>
      <div class="summary">
       <strong>{{ a.name }}　{{ a.links.length }} 个连接</strong>
       <small>{{ address(a.sender) }} · {{ lastUse(a) }}</small>
       <span v-if="a.links.some(expiring)" class="expire">Token 即将到期，请更换</span>
      </div>
     </template>
     <div v-for="id in a.accounts" :key="id" class="actions">
      <span>{{ address(id) }}</span>
      <el-button v-if="!site" link @click="change(a,'remove',{account:id})">移除邮箱</el-button>
     </div>
     <div v-for="link in a.links" :key="link.id" class="connection">
      <div class="actions"><strong>{{ link.label }}</strong>
       <el-tag>{{ link.kind==='oauth'?'OAuth':'Token' }}</el-tag>
       <el-button link type="danger" @click="change(a,'disconnect',{link:link.id})">断开</el-button></div>
      <div>{{ site?'管理全站':link.readonly?'只读':'收发和整理' }} · {{ date(link.used) }}</div>
      <div v-if="!site">{{ link.accounts.filter(id=>a.accounts.includes(id)).map(address).join('、') || '没有可用邮箱' }}</div>
      <div v-if="link.kind==='token'" :class="{expire:expiring(link)}">{{ date(link.expires) }} 到期</div>
     </div>
     <div class="actions">
      <el-button type="primary" @click="connect(a)" :disabled="!a.accounts.length">添加连接</el-button>
      <el-button text @click="history(a.id)">操作记录</el-button>
      <el-button text type="danger" @click="change(a,'disable')">停用智能体</el-button>
     </div>
    </el-collapse-item>
   </el-collapse>
  </template>
  <el-dialog v-model="creating" title="新建智能体" width="min(440px,94vw)" append-to-body>
   <div class="agent-form">
    <el-input v-model="form.name" placeholder="智能体名称" maxlength="80"/>
    <el-checkbox v-if="manage" v-model="form.site">管理全站</el-checkbox>
    <el-select v-if="manage" v-model="form.sender" placeholder="选择独立地址">
     <el-option v-for="a in available" :key="a.id" :value="a.id" :label="a.email"/>
    </el-select>
    <template v-else>
     <el-select v-model="form.accounts" multiple placeholder="选择邮箱">
      <el-option v-for="a in available" :key="a.id" :value="a.id" :label="a.email"/>
     </el-select>
     <el-select v-model="form.sender" placeholder="默认发件地址">
      <el-option v-for="id in form.accounts" :key="id" :value="id" :label="address(id)"/>
     </el-select>
    </template>
    <el-button v-perm="'account:add'" @click="account.agentAdd++">新建专用地址</el-button>
    <el-button type="primary" :disabled="!form.name || !form.sender || (manage && !form.site)" :loading="busy" @click="create">创建</el-button>
   </div>
  </el-dialog>
  <el-dialog v-model="adding" title="添加连接" width="min(460px,94vw)" append-to-body @closed="secret=''">
   <div v-if="secret" class="agent-form">
    <strong>Token 只显示这一次</strong>
    <el-input type="textarea" readonly :rows="3" :model-value="secret"/>
    <el-button type="primary" @click="copy(secret)">复制 Token</el-button>
    <p>填入客户端的凭据栏。共用这枚 Token 的客户端会一起断开。</p>
   </div>
   <div v-else-if="agent" class="agent-form">
    <el-radio-group v-model="mode"><el-radio-button value="OAuth">OAuth</el-radio-button><el-radio-button value="Token">Token</el-radio-button></el-radio-group>
    <template v-if="mode==='OAuth'">
     <code>{{ data.endpoint }}</code>
     <el-button @click="copy(data.endpoint)">复制 MCP 地址</el-button>
     <p>将地址填入客户端，登录后选择「{{ agent.name }}」。</p>
    </template>
    <template v-else>
     <el-input v-model="grant.label" placeholder="客户端名称" maxlength="80"/>
     <GrantFields v-model="grant" :agent="agent" :accounts="data.accounts"/>
     <el-select v-model="grant.days"><el-option v-for="n in [7,30,90]" :key="n" :label="n+' 天'" :value="n"/></el-select>
     <el-button type="primary" :disabled="!grant.accounts.length || !grant.label" :loading="busy" @click="issue">创建 Token</el-button>
    </template>
   </div>
  </el-dialog>
  <el-dialog v-model="logging" title="最近 30 天的操作记录" width="min(820px,96vw)" append-to-body>
   <div class="actions">
    <el-date-picker v-model="range" type="datetimerange" value-format="x" start-placeholder="开始时间" end-placeholder="结束时间"/>
    <el-input v-model="query.client" placeholder="客户端名称" clearable/>
    <el-input v-model="query.action" placeholder="操作名称" clearable/>
    <el-select v-model="query.result" clearable placeholder="结果"><el-option value="ok" label="成功"/><el-option value="failed" label="失败"/></el-select>
    <el-button @click="load(0)">查询</el-button>
   </div>
   <el-table :data="logs" max-height="360">
    <el-table-column label="时间" min-width="160"><template #default="{row}">{{ date(row.at) }}</template></el-table-column>
    <el-table-column prop="actor" label="用户编号"/>
    <el-table-column prop="label" label="客户端"/>
    <el-table-column prop="action" label="操作" min-width="130"/>
    <el-table-column label="结果"><template #default="{row}">{{ row.result==='ok'?'成功':'失败' }}</template></el-table-column>
   </el-table>
   <el-button :disabled="!query.offset" @click="load(query.offset-50)">上一页</el-button>
   <el-button :disabled="logs.length<50" @click="load(query.offset+50)">下一页</el-button>
  </el-dialog>
 </section>
</template>
<script setup>
import {computed,onMounted,onActivated,ref,watch} from 'vue'
import {useRoute} from 'vue-router'
import {useAccountStore} from '@/store/account'
import {useUserStore} from '@/store/user'
import http from '@/axios'
import GrantFields from './GrantFields.vue'

const props=defineProps({site:Boolean,consent:Boolean})
const flow=useRoute().query.flow
const account=useAccountStore(), user=useUserStore()
const data=ref({accounts:[],agents:[]}),manage=ref(props.site),active=ref(''),expanded=ref('')
const creating=ref(false),adding=ref(false),busy=ref(false),logging=ref(false)
const client=ref(),error=ref(''),form=ref({}),grant=ref({accounts:[]}),mode=ref('OAuth'),secret=ref('')
const logs=ref([]),range=ref([]),query=ref({})
const agents=computed(()=>data.value.agents.filter(a=>!!a.site===manage.value))
const agent=computed(()=>agents.value.find(a=>a.id===active.value))
const available=computed(()=>data.value.accounts.filter(a=>!manage.value||a.email!==user.user.email))
const address=id=>data.value.accounts.find(a=>a.id===id)?.email||'邮箱已移除'
const date=t=>t?new Date(t).toLocaleString():'尚未使用'
const lastUse=a=>date(Math.max(0,...a.links.map(l=>l.used||0)))
const expiring=l=>l.kind==='token'&&l.expires<=Date.now()+7*86400000
const refresh=async()=>{ data.value=await http.get('/agent/list') }
let mounted=false
onActivated(()=>{if(mounted)refresh()})
onMounted(async()=>{
 if(window.top!==window.self){error.value='请在新窗口打开连接请求';return}
 await refresh()
 mounted=true
 if(props.consent){
  try{client.value=await http.post('/agent/consent',{flow});choose()}
  catch{error.value='连接请求已过期，请从客户端重新连接'}
 }
})
async function perform(fn){
 if(busy.value)return
 busy.value=true
 try{await fn()}finally{busy.value=false}
}
async function copy(value){
 try{await navigator.clipboard.writeText(value);ElMessage.success('已复制')}
 catch{ElMessage.warning('请选中并复制')}
}
function start(){
 const id=account.currentAccountId||available.value[0]?.id
 form.value={name:'',site:false,sender:manage.value?null:id,accounts:manage.value?[]:[id]}
 creating.value=true
}
watch(()=>form.value.accounts,ids=>{if(!manage.value&&ids&&!ids.includes(form.value.sender))form.value.sender=ids[0]},{deep:true})
watch(()=>account.agentCreated,async id=>{
 if(!creating.value)return
 await refresh()
 form.value.accounts=[...form.value.accounts,id]
 form.value.sender=id
})
function create(){return perform(async()=>{
 const f=form.value
 const {id}=await http.post('/agent/create',{...f,accounts:manage.value?[f.sender]:f.accounts})
 await refresh()
 creating.value=false
 expanded.value=id
 choose(id)
})}
function choose(id){
 active.value=id||agents.value[0]?.id
 grant.value={agent:active.value,site:manage.value,accounts:[...(agent.value?.accounts||[])],readonly:false,label:'',days:90}
}
function connect(a){choose(a.id);secret.value='';mode.value='OAuth';adding.value=true}
function issue(){return perform(async()=>{
 secret.value=(await http.post('/agent/link',grant.value)).token
 await refresh()
})}
function approve(allow){return perform(async()=>{
 const {redirect}=await http.post('/agent/consent',{...grant.value,flow,allow})
 location.replace(redirect)
})}
async function change(a,action,values={}){
 const message={disconnect:'断开后，这个客户端需要重新连接。',disable:'停用后，所有连接都会断开。邮件和草稿仍会保留。',remove:'移除后，这个智能体将无法访问该邮箱。'}[action]
 await ElMessageBox.confirm(message,a.name,{confirmButtonText:'确定',cancelButtonText:'取消'})
 await http.post('/agent/change',{agent:a.id,action,...values})
 await refresh()
}
function history(id){query.value={agent:id||undefined,site:props.site};range.value=[];logging.value=true;load(0)}
async function load(offset){
 query.value.offset=offset
 logs.value=await http.get('/agent/log',{params:{...query.value,from:range.value?.[0],to:range.value?.[1]}})
}
</script>
<style scoped>
.agent-panel{width:100%;min-width:0;overflow-wrap:anywhere;color:var(--el-text-color-primary);font-size:14px}
.heading{font-size:18px;margin-right:auto}
.actions{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:10px 0}
.actions :is(.el-select,.el-input){flex:1;min-width:115px}
.actions .el-button,.agent-form .el-button{margin:0}
.summary,.connection{display:grid;gap:5px;padding:12px 0;line-height:1.5;text-align:left;overflow-wrap:anywhere;min-width:0}
.summary small,.connection{color:var(--el-text-color-secondary)}
.connection{border-top:1px solid var(--el-border-color-lighter)}
.expire{color:var(--el-color-warning)}
.agent-form{display:grid;gap:16px;overflow-wrap:anywhere}
.consent{padding:28px;max-width:560px;margin:6vh auto;overflow:auto;box-sizing:border-box;line-height:1.7}
</style>
