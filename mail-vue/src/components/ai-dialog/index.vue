<template>
  <el-dialog v-model="visible" :title="dialogTitle" width="min(600px, calc(100% - 24px))" :before-close="handleClose" class="ai-dialog" @opened="onOpened">
    <div class="ai-content">
      <div class="ai-result" ref="resultRef" :aria-busy="loading">
        <div v-if="loading && !result" class="ai-loading" role="status">
          <Icon class="loading-icon" icon="svg-spinners:ring-resize" width="18" height="18" />
          <span>{{ $t('aiGenerating') }}</span>
        </div>
        <div v-else-if="result" class="ai-text" v-html="previewHtml"></div>
        <div v-else-if="!error" class="ai-placeholder">
          <span>{{ $t('aiReady') }}</span>
        </div>
        <div v-if="error" class="ai-error">
          <el-alert :title="error" type="error" show-icon :closable="false" />
        </div>
      </div>
      <div v-if="promptVisible" class="ai-prompt-input">
        <el-input v-model="userPrompt" :placeholder="$t('aiInputPrompt')" type="textarea" :rows="3" />
      </div>
    </div>
    <template #footer>
      <div class="ai-footer">
        <div class="ai-footer-left">
          <el-button v-if="complete" @click="copyResult">{{ $t('aiCopy') }}</el-button>
          <el-button v-if="result || error" :disabled="loading" @click="startChat">{{ $t('aiRegenerate') }}</el-button>
        </div>
        <div class="ai-footer-right">
          <el-button v-if="complete && showInsert" type="primary" @click="handleInsert">{{ $t(props.action === 'polish' ? 'aiReplaceBody' : 'aiInsertEditor') }}</el-button>
          <el-button v-if="props.action === 'generate' && !loading && !result && !error" type="primary" :disabled="!userPrompt.trim()" @click="startChat">{{ $t('aiGenerate') }}</el-button>
          <el-button @click="handleClose">{{ $t('cancel') }}</el-button>
        </div>
      </div>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref, computed, watch, nextTick, onBeforeUnmount } from 'vue'
import { ElMessage } from 'element-plus'
import { Icon } from '@iconify/vue'
import { aiChat } from '@/request/ai.js'
import { aiMarkdownToHtml } from '@/utils/ai-markdown.js'
import { emailTextFromHtml } from '@/utils/email-html.js'
import { useI18n } from 'vue-i18n'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  action: { type: String, default: '' },
  content: { type: String, default: '' },
  subject: { type: String, default: '' },
  metadata: { type: Object, default: () => ({}) },
  showInsert: { type: Boolean, default: false },
  promptVisible: { type: Boolean, default: false }
})

const emit = defineEmits(['update:modelValue', 'insert'])

const { t } = useI18n()

const visible = computed({
  get: () => props.modelValue,
  set: (val) => emit('update:modelValue', val)
})

const result = ref('')
const error = ref('')
const loading = ref(false)
const previewHtml = computed(() => aiMarkdownToHtml(result.value))
const complete = computed(() => !loading.value && !error.value && Boolean(previewHtml.value))
const resultRef = ref(null)
const userPrompt = ref('')
let abortController = null

const dialogTitle = computed(() => {
  const titles = {
    translate: t('aiTranslate'),
    summarize: t('aiSummarize'),
    reply: t('aiReply'),
    polish: t('aiPolish'),
    generate: t('aiGenerate')
  }
  return titles[props.action] || t('aiGenerate')
})

const promptVisible = computed(() => {
  return props.promptVisible || props.action === 'generate'
})

watch(() => props.modelValue, (val) => {
  abortController?.abort()
  abortController = null
  if (val) {
    result.value = ''
    error.value = ''
    loading.value = false
    userPrompt.value = ''
  }
})
onBeforeUnmount(() => abortController?.abort())

function onOpened() {
  if (visible.value && props.action && props.action !== 'generate') {
    startChat()
  }
}

function startChat() {
  if (props.action === 'generate' && !userPrompt.value.trim()) return
  abortController?.abort()

  result.value = ''
  error.value = ''
  loading.value = true

  const params = {
    action: props.action,
    content: props.content,
    subject: props.subject,
    language: t('aiLanguage'),
    metadata: props.metadata
  }

  if (props.action === 'generate') {
    params.prompt = userPrompt.value
  }

  abortController = aiChat(params, {
    onMessage(text) {
      result.value += text
      nextTick(() => {
        if (resultRef.value) {
          resultRef.value.scrollTop = resultRef.value.scrollHeight
        }
      })
    },
    onDone() {
      loading.value = false
      abortController = null
    },
    onError(err) {
      error.value = err
      loading.value = false
      abortController = null
    }
  })
}

function handleInsert() {
  emit('insert', result.value)
  handleClose()
}

async function copyResult() {
  const html = previewHtml.value
  const plain = emailTextFromHtml(html)
  const clipboard = navigator.clipboard
  try {
    if (clipboard?.write && typeof ClipboardItem === 'function') {
      try {
        await clipboard.write([new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([plain], { type: 'text/plain' }),
        })])
      } catch {
        await clipboard.writeText(plain)
      }
    } else {
      await clipboard.writeText(plain)
    }
    ElMessage({ message: t('aiCopySuccess'), type: 'success', plain: true })
  } catch {
    ElMessage({ message: t('aiCopyFail'), type: 'error', plain: true })
  }
}

function handleClose() {
  if (abortController) {
    abortController.abort()
    abortController = null
  }
  visible.value = false
}

</script>

<style scoped lang="scss">
.ai-content {
  min-height: 200px;
}

.ai-result {
  max-height: min(400px, 50dvh);
  overflow: auto;
  padding: 12px;
  background: var(--el-fill-color-light);
  border-radius: 8px;
  min-height: 150px;
}

.ai-loading {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--el-text-color-secondary);
  font-size: 14px;

  .loading-icon {
    animation: rotating 1.5s linear infinite;
  }
}

@keyframes rotating {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

.ai-text {
  font-size: 14px;
  line-height: 1.8;
  color: var(--el-text-color-primary);
  overflow-wrap: anywhere;

  :deep(p), :deep(ul), :deep(ol), :deep(blockquote), :deep(pre) {
    margin: 0 0 0.75em;
  }

  :deep(ul), :deep(ol) {
    padding-inline-start: 1.5em;
  }

  :deep(ul) {
    list-style-type: disc;
  }

  :deep(ol) {
    list-style-type: decimal;
  }

  :deep(h1), :deep(h2), :deep(h3), :deep(h4), :deep(h5), :deep(h6) {
    margin: 0 0 0.5em;
    line-height: 1.4;
  }

  :deep(blockquote) {
    border-inline-start: 2px solid var(--el-border-color);
    padding-inline-start: 0.8em;
  }

  :deep(pre) {
    overflow-x: auto;
    padding: 0.6em;
    border-radius: 4px;
    background: var(--el-fill-color);
  }

  :deep(a) {
    color: var(--el-color-primary);
    text-decoration: underline;
  }
}

.ai-error {
  padding: 0;
}

.ai-placeholder {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 120px;
  color: var(--el-text-color-placeholder);
  font-size: 14px;
}

.ai-prompt-input {
  margin-top: 12px;
}

.ai-footer {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 12px;
  justify-content: space-between;
  align-items: center;
  width: 100%;

  .ai-footer-left,
  .ai-footer-right {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .ai-footer-right {
    margin-inline-start: auto;
  }

  :deep(.el-button + .el-button) {
    margin-inline-start: 0;
  }
}
</style>
