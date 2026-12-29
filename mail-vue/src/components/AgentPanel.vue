<template>
  <section v-if="!site || data.site" class="agent-panel" :class="{ consent }">
    <template v-if="consent">
      <h2>{{ tr('agent.connect') }}</h2>
      <template v-if="client">
        <strong>{{ client.name }}</strong>
        <p>
          {{ tr('agent.callback') }}　<bdi>{{ client.redirect_uri }}</bdi>
        </p>
        <p>
          {{ tr('agent.client') }}　<bdi>{{ client.client_id }}</bdi>
        </p>
        <el-radio-group v-if="data.site" v-model="manage" @change="choose()">
          <el-radio-button :value="false">{{ tr('agent.personal') }}</el-radio-button>
          <el-radio-button :value="true">{{ tr('agent.site') }}</el-radio-button>
        </el-radio-group>
        <div class="actions">
          <el-select v-model="active" :placeholder="tr('agent.choose')" @change="choose">
            <el-option v-for="a in agents" :key="a.id" :label="a.name" :value="a.id" />
          </el-select>
          <el-button @click="start">{{ tr('agent.create') }}</el-button>
        </div>
        <GrantFields v-if="agent" v-model="grant" :agent="agent" :accounts="data.accounts" />
        <div class="actions">
          <el-button @click="approve(false)" :disabled="busy">{{ tr('agent.cancel') }}</el-button>
          <el-button type="primary" @click="approve(true)" :loading="busy" :disabled="!grant.accounts.length">{{
            tr('agent.allow')
          }}</el-button>
        </div>
      </template>
      <p v-else>{{ error }}</p>
    </template>
    <template v-else>
      <div class="actions" :class="{ 'card-title': site }">
        <strong class="heading">{{ tr('agent.title') }}</strong>
        <div class="panel-buttons">
          <el-button type="primary" @click="start">{{ tr('agent.create') }}</el-button>
          <el-button text @click="history(false)">{{ site ? tr('agent.siteHistory') : tr('agent.history') }}</el-button>
        </div>
      </div>
      <div :class="{ 'card-content': site }">
        <div class="actions">
          <code>{{ data.endpoint }}</code>
          <el-button link type="primary" @click="copy(data.endpoint)">{{ tr('agent.copyUrl') }}</el-button>
        </div>
        <el-collapse v-if="agents.length" v-model="expanded" accordion>
          <el-collapse-item v-for="a in agents" :key="a.id" :name="a.id">
            <template #title>
              <div class="summary">
                <strong>{{ a.name }}　{{ tr('agent.count', { n: a.links.length }) }}</strong>
                <small>{{ address(a.accounts.includes(a.sender) ? a.sender : a.accounts[0]) }} · {{ lastUse(a) }}</small>
                <span v-if="a.links.some(expiring)" class="expire">{{ tr('agent.warning') }}</span>
              </div>
            </template>
            <div v-for="id in a.accounts" :key="id" class="actions">
              <span>{{ address(id) }}</span>
              <el-button v-if="!site" link @click="change(a, 'remove', { account: id })">{{
                tr('agent.remove')
              }}</el-button>
            </div>
            <div v-for="link in a.links" :key="link.id" class="connection">
              <div class="actions">
                <strong>{{ link.label }}</strong>
                <el-tag>{{ link.kind === 'oauth' ? 'OAuth' : 'Token' }}</el-tag>
                <el-button link type="danger" @click="change(a, 'disconnect', { link: link.id })">{{
                  tr('agent.disconnect')
                }}</el-button>
              </div>
              <div>
                {{ site ? tr('agent.site') : link.readonly ? tr('agent.read') : tr('agent.write') }} ·
                {{ date(link.used) }}
              </div>
              <div v-if="!site">
                {{
                  link.accounts
                    .filter((id) => a.accounts.includes(id))
                    .map(address)
                    .join('、') || tr('agent.empty')
                }}
              </div>
              <div v-if="link.kind === 'token'" :class="{ expire: expiring(link) }">
                {{ link.expires <= Date.now() ? tr('agent.expired') : tr('agent.expires', { date: date(link.expires) }) }}
              </div>
            </div>
            <div class="actions">
              <el-button type="primary" @click="connect(a)" :disabled="!a.accounts.length">{{
                tr('agent.add')
              }}</el-button>
              <el-button text @click="history(a.id)">{{ tr('agent.history') }}</el-button>
              <el-button text type="danger" @click="change(a, 'disable')">{{ tr('agent.disable') }}</el-button>
            </div>
          </el-collapse-item>
        </el-collapse>
      </div>
    </template>
    <el-dialog v-model="creating" :title="tr('agent.create')" width="min(440px,94vw)" append-to-body>
      <div class="agent-form">
        <el-input v-model="form.name" :placeholder="tr('agent.name')" maxlength="80" />
        <el-checkbox v-if="manage" v-model="form.site">{{ tr('agent.site') }}</el-checkbox>
        <el-select v-if="manage" v-model="form.sender" :placeholder="tr('agent.dedicated')">
          <el-option v-for="a in available" :key="a.id" :value="a.id" :label="a.email" />
        </el-select>
        <template v-else>
          <el-select v-model="form.accounts" multiple :placeholder="tr('agent.addresses')">
            <el-option v-for="a in available" :key="a.id" :value="a.id" :label="a.email" />
          </el-select>
          <el-select v-model="form.sender" :placeholder="tr('agent.sender')">
            <el-option v-for="id in form.accounts" :key="id" :value="id" :label="address(id)" />
          </el-select>
        </template>
        <el-button v-perm="'account:add'" @click="account.agentAdd++">{{ tr('agent.newAddress') }}</el-button>
        <el-button
          type="primary"
          :disabled="!form.name || !form.sender || (manage && !form.site)"
          :loading="busy"
          @click="create"
          >{{ tr('agent.save') }}</el-button
        >
      </div>
    </el-dialog>
    <el-dialog v-model="adding" :title="tr('agent.add')" width="min(460px,94vw)" append-to-body @closed="secret = ''">
      <div v-if="secret" class="agent-form">
        <strong>{{ tr('agent.once') }}</strong>
        <el-input type="textarea" readonly :rows="3" :model-value="secret" />
        <el-button type="primary" @click="copy(secret)">{{ tr('agent.copyToken') }}</el-button>
        <p>{{ tr('agent.shared') }}</p>
      </div>
      <div v-else-if="agent" class="agent-form">
        <el-radio-group v-model="mode"
          ><el-radio-button value="OAuth">OAuth</el-radio-button
          ><el-radio-button value="Token">Token</el-radio-button></el-radio-group
        >
        <template v-if="mode === 'OAuth'">
          <code>{{ data.endpoint }}</code>
          <el-button @click="copy(data.endpoint)">{{ tr('agent.copyUrl') }}</el-button>
          <p>{{ tr('agent.linkHelp', { name: agent.name }) }}</p>
        </template>
        <template v-else>
          <el-input v-model="grant.label" :placeholder="tr('agent.clientName')" maxlength="80" />
          <GrantFields v-model="grant" :agent="agent" :accounts="data.accounts" />
          <el-select v-model="grant.days"
            ><el-option v-for="n in [7, 30, 90]" :key="n" :label="tr('agent.days', { n })" :value="n"
          /></el-select>
          <el-button type="primary" :disabled="!grant.accounts.length || !grant.label" :loading="busy" @click="issue">{{
            tr('agent.newToken')
          }}</el-button>
        </template>
      </div>
    </el-dialog>
    <el-dialog v-model="logging" :title="tr('agent.recent')" width="min(820px,96vw)" append-to-body>
      <div class="actions">
        <el-date-picker
          v-model="range"
          type="datetimerange"
          value-format="x"
          :start-placeholder="tr('agent.from')"
          :end-placeholder="tr('agent.to')"
        />
        <el-input v-model="query.client" :placeholder="tr('agent.clientName')" clearable />
        <el-input v-model="query.action" :placeholder="tr('agent.actionName')" clearable />
        <el-select v-model="query.result" clearable :placeholder="tr('agent.result')"
          ><el-option value="ok" :label="tr('agent.ok')" /><el-option value="failed" :label="tr('agent.failed')"
        /></el-select>
        <el-button @click="load(0)">{{ tr('agent.filter') }}</el-button>
      </div>
      <el-table :data="logs" max-height="360">
        <el-table-column :label="tr('agent.time')" min-width="160"
          ><template #default="{ row }">{{ date(row.at) }}</template></el-table-column
        >
        <el-table-column prop="actor" :label="tr('agent.actor')" />
        <el-table-column prop="label" :label="tr('agent.client')" />
        <el-table-column prop="action" :label="tr('agent.action')" min-width="130" />
        <el-table-column :label="tr('agent.result')"
          ><template #default="{ row }">{{
            row.result === 'ok' ? tr('agent.ok') : tr('agent.failed')
          }}</template></el-table-column
        >
      </el-table>
      <el-button :disabled="!query.offset" @click="load(query.offset - 50)">{{ tr('agent.previous') }}</el-button>
      <el-button :disabled="logs.length < 50" @click="load(query.offset + 50)">{{ tr('agent.next') }}</el-button>
    </el-dialog>
  </section>
</template>
<script setup>
import { useI18n } from 'vue-i18n'
const { t: tr } = useI18n()
import { computed, onMounted, onActivated, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useAccountStore } from '@/store/account'
import { useUserStore } from '@/store/user'
import http from '@/axios'
import GrantFields from './GrantFields.vue'

const props = defineProps({ site: Boolean, consent: Boolean })
const flow = useRoute().query.flow
const account = useAccountStore(),
  user = useUserStore()
const data = ref({ accounts: [], agents: [] }),
  manage = ref(props.site),
  active = ref(''),
  expanded = ref('')
const creating = ref(false),
  adding = ref(false),
  busy = ref(false),
  logging = ref(false)
const client = ref(),
  error = ref(''),
  form = ref({}),
  grant = ref({ accounts: [] }),
  mode = ref('OAuth'),
  secret = ref('')
const logs = ref([]),
  range = ref([]),
  query = ref({})
const agents = computed(() => data.value.agents.filter((a) => !!a.site === manage.value))
const agent = computed(() => agents.value.find((a) => a.id === active.value))
const available = computed(() => data.value.accounts.filter((a) => !manage.value || a.email !== user.user.email))
const address = (id) => data.value.accounts.find((a) => a.id === id)?.email || tr('agent.removed')
const date = (time) => (time ? new Date(time).toLocaleString() : tr('agent.unused'))
const lastUse = (a) => date(Math.max(0, ...a.links.map((l) => l.used || 0)))
const expiring = (l) => l.kind === 'token' && l.expires > Date.now() && l.expires <= Date.now() + 7 * 86400000
const refresh = async () => {
  data.value = await http.get('/agent/list')
}
let mounted = false
onActivated(() => {
  if (mounted) refresh()
})
onMounted(async () => {
  if (window.top !== window.self) {
    error.value = tr('agent.frame')
    return
  }
  await refresh()
  mounted = true
  if (props.consent) {
    try {
      client.value = await http.post('/agent/consent', { flow })
      choose()
    } catch {
      error.value = tr('agent.retry')
    }
  }
})
async function perform(fn) {
  if (busy.value) return
  busy.value = true
  try {
    await fn()
  } finally {
    busy.value = false
  }
}
async function copy(value) {
  try {
    await navigator.clipboard.writeText(value)
    ElMessage.success(tr('agent.copied'))
  } catch {
    ElMessage.warning(tr('agent.select'))
  }
}
function start() {
  const id = available.value.find((a) => a.id === account.currentAccountId)?.id || available.value[0]?.id
  form.value = { name: '', site: false, sender: manage.value ? null : id, accounts: manage.value ? [] : [id] }
  creating.value = true
}
watch(
  () => form.value.accounts,
  (ids) => {
    if (!manage.value && ids && !ids.includes(form.value.sender)) form.value.sender = ids[0]
  },
  { deep: true },
)
watch(
  () => account.agentCreated,
  async (id) => {
    if (!creating.value) return
    await refresh()
    form.value.accounts = [...form.value.accounts, id]
    form.value.sender = id
  },
)
function create() {
  return perform(async () => {
    const f = form.value
    const { id } = await http.post('/agent/create', { ...f, accounts: manage.value ? [f.sender] : f.accounts })
    await refresh()
    creating.value = false
    expanded.value = id
    choose(id)
  })
}
function choose(id) {
  active.value = id || agents.value[0]?.id
  grant.value = {
    agent: active.value,
    site: manage.value,
    accounts: [...(agent.value?.accounts || [])],
    readonly: false,
    label: '',
    days: 90,
  }
}
function connect(a) {
  choose(a.id)
  secret.value = ''
  mode.value = 'OAuth'
  adding.value = true
}
function issue() {
  return perform(async () => {
    secret.value = (await http.post('/agent/link', grant.value)).token
    await refresh()
  })
}
function approve(allow) {
  return perform(async () => {
    const { redirect } = await http.post('/agent/consent', { ...grant.value, flow, allow })
    location.replace(redirect)
  })
}
async function change(a, action, values = {}) {
  const message = {
    disconnect: tr('agent.disconnectPrompt'),
    disable: tr('agent.disablePrompt'),
    remove: tr('agent.removePrompt'),
  }[action]
  await ElMessageBox.confirm(message, a.name, {
    confirmButtonText: tr('agent.confirm'),
    cancelButtonText: tr('agent.cancel'),
  })
  await http.post('/agent/change', { agent: a.id, action, ...values })
  await refresh()
}
function history(id) {
  query.value = { agent: id || undefined, site: props.site }
  range.value = []
  logging.value = true
  load(0)
}
async function load(offset) {
  query.value.offset = offset
  logs.value = await http.get('/agent/log', {
    params: { ...query.value, from: range.value?.[0], to: range.value?.[1] },
  })
}
</script>
<style scoped>
.agent-panel {
  width: 100%;
  min-width: 0;
  overflow-wrap: anywhere;
  color: var(--el-text-color-primary);
  font-size: 14px;
}
.heading {
  font-size: 18px;
  margin-right: auto;
}
.card-title .heading {
  font-size: inherit;
}
.actions,
.panel-buttons {
  display: flex;
  gap: 10px;
  align-items: center;
  flex-wrap: wrap;
}
.actions {
  margin: 10px 0;
}
.actions.card-title,
.card-content > .actions {
  margin: 0;
}
.actions :is(.el-select, .el-input) {
  flex: 1;
  min-width: 115px;
}
.actions .el-button,
.agent-form .el-button {
  margin: 0;
}
.summary,
.connection {
  display: grid;
  gap: 5px;
  padding: 12px 0;
  line-height: 1.5;
  text-align: left;
  overflow-wrap: anywhere;
  min-width: 0;
}
.summary small,
.connection {
  color: var(--el-text-color-secondary);
}
.connection {
  border-top: 1px solid var(--el-border-color-lighter);
}
.expire {
  color: var(--el-color-warning);
}
.agent-form {
  display: grid;
  gap: 16px;
  overflow-wrap: anywhere;
}
.consent {
  padding: 28px;
  max-width: 560px;
  margin: 6vh auto;
  overflow: auto;
  box-sizing: border-box;
  line-height: 1.7;
}
</style>
