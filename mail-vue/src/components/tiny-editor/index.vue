<template>
  <div class="editor-box" :class="showLoading ? 'editor-box-loading' : ''">
    <loading class="loading" v-if="showLoading"/>
    <textarea v-show="!showLoading" style="outline: none" :id="editorId" ref="editorRef"></textarea>
  </div>
</template>

<script>
let scriptPromise

function loadTinyMce() {
  if (window.tinymce) return Promise.resolve()
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script')
      script.src = import.meta.env.BASE_URL + 'tinymce/tinymce.min.js'
      script.onload = resolve
      script.onerror = () => {
        script.remove()
        reject(new Error('Editor script could not load'))
      }
      document.head.appendChild(script)
    }).catch(error => {
      scriptPromise = undefined
      throw error
    })
  }
  return scriptPromise
}
</script>

<script setup>
import {ref, onMounted, onBeforeUnmount, watch, nextTick, shallowRef, computed} from 'vue';
import { ElMessage } from 'element-plus'
import loading from "@/components/loading/index.vue";
import {useI18n} from 'vue-i18n'
import {useUiStore} from '@/store/ui.js'
import {useSettingStore} from '@/store/setting.js'

defineExpose({
  clearEditor,
  focus,
  getContent,
  setContent,
  insertContent
})

const props = defineProps({
  defValue: {
    type: String,
    default: ''
  },
  editorId: {
    type: String,
    default: () => `editor-${Date.now()}`
  }
});


const {locale, t} = useI18n()
const emit = defineEmits(['change', 'focus', 'ready']);
const editor = shallowRef(null);
const isInitialized = ref(false);
const editorRef = ref(null);
const showLoading = ref(false);
const uiStore = useUiStore();
const settingStore = useSettingStore();
let generation = 0

onMounted(() => {
  initTinyMCE();
});

onBeforeUnmount(() => {
  generation++
  destroyEditor();
});

watch(() => props.defValue, (newValue) => {
  if (isInitialized.value && editor.value && editor.value.getContent() !== newValue) {
    editor.value.setContent(newValue);
  }
});

watch(() => [uiStore.dark, settingStore.lang], () => {
  void initTinyMCE();
});

const language = computed(() => {
  if (locale.value === 'zh') {
    return 'zh_CN'
  }

  return 'en'
})

function clearEditor() {
  if (isInitialized.value && editor.value) {
    editor.value.setContent('');
  }
}

async function initTinyMCE() {
  const version = ++generation
  destroyEditor()
  showLoading.value = true
  try {
    await loadTinyMce()
    if (version !== generation) return
    showLoading.value = false
    await nextTick()
    if (version === generation && editorRef.value) await initEditor(version)
  } catch {
    if (version === generation) {
      showLoading.value = false
      ElMessage.error(t('editorLoadFailed'))
    }
  }
}

function initEditor(version) {
  return window.tinymce.init({
    target: editorRef.value,
    statusbar: false,
    height: "100%",
    auto_focus: true,
    //relative_urls: false,  //阻止 img标签域名和网站域名相同 自动把链接转换相对路径
    //remove_script_host: false, // 阻止删除 URL 中的域名
    forced_root_block: 'div',
    skin: `${uiStore.dark ? 'oxide-dark' : 'oxide'}`,
    content_css: `${import.meta.env.BASE_URL}tinymce/css/index.css,${uiStore.dark ? 'dark' : 'default'}`,
    content_style: `:root {
         --scrollbar-track-color: ${uiStore.dark ? '#141414' : '#FFFFFF'};
         --scrollbar-thumb-color: ${uiStore.dark ? '#8D9095' : '#A8ABB2'};
    }`,
    plugins: 'link image advlist lists  emoticons fullscreen  table preview code',
    toolbar: 'bold emoticons forecolor backcolor italic fontsize | alignleft aligncenter alignright alignjustify | outdent indent |  bullist numlist | link image  | table code preview fullscreen',
    toolbar_mode: 'scrolling',
    font_size_formats: '8px 10px 12px 14px 16px 18px 24px 36px',
    emoticons_search: false,
    language: language.value,
    language_load: true,
    menubar: false,
    license_key: 'gpl',
    noneditable_class: 'mceNonEditable',
    setup: (ed) => {
      if (version === generation) editor.value = ed;
      ed.on('init', () => {
        if (version !== generation) {
          ed.remove()
          return
        }
        ed.setContent(props.defValue);
        isInitialized.value = true;
        showLoading.value = false;
        emit('ready');
      });
      ed.on('input change', () => {
        const content = ed.getContent();
        const text = ed.getContent({format: 'text'});
        emit('change', content, text);
      });
      ed.on('focus', () => {
        emit('focus', focus);
      })
    },
    autofocus: true,
    branding: false,
    file_picker_types: 'image',
    image_dimensions: false,
    image_description: false,
    link_title: false,
    dialog_type: 'none',
    file_picker_callback: (callback, value, meta) => {
      const input = document.createElement('input');
      input.setAttribute('type', 'file');
      input.setAttribute('accept', 'image/*');

      input.addEventListener('change', async (e) => {
        let file = e.target.files[0];
        const reader = new FileReader();
        reader.onload = () => {
          const id = 'blobid' + (new Date()).getTime();
          if (!editor.value || version !== generation) return;
          const blobCache = editor.value.editorUpload.blobCache;
          const base64 = reader.result.split(',')[1];
          const blobInfo = blobCache.create(id, file, base64);
          blobCache.add(blobInfo);

          callback(blobInfo.blobUri(), {title: file.name});
        }
        reader.readAsDataURL(file);
      });

      input.click();
    }
  });
}

function focus() {
  if (!isInitialized.value || !editor.value) {
    return false
  }
  nextTick(() => {
    editor.value?.focus()
  })
  return true
}

function getContent(options) {
  if (!isInitialized.value || !editor.value) {
    return ''
  }
  return editor.value.getContent(options)
}

function setContent(content) {
  if (isInitialized.value && editor.value) {
    editor.value.setContent(content)
    return true
  }
  return false
}

function insertContent(html) {
  const current = isInitialized.value && editor.value;
  if (!current) return false;
  current.insertContent(html);
  emit('change', current.getContent(), current.getContent({ format: 'text' }));
  return true;
}

function destroyEditor() {
  if (editor.value) {
    editor.value.destroy();
    editor.value = null;
  }
  isInitialized.value = false;
}
</script>

<style lang="scss" scoped>
.editor-box {
  height: 100%;
  width: 100%;
}

.loading {
  margin: auto;
}

.editor-box-loading {
  display: flex;
  align-items: center;
  justify-content: center;
}

:deep(.tox-tbtn.tox-tbtn--select.tox-tbtn--bespoke) {
  width: 80px !important;
}

:deep(.tox.tox-tinymce.tox-fullscreen) {
  padding-right: 15px;
  padding-left: 15px;
  padding-bottom: 15px;
  background: var(--el-bg-color);
  @media (max-width: 767px) {
    padding-right: 10px;
    padding-left: 10px;
    padding-bottom: 10px;
  }
}

:deep(.tox-tinymce) {
  border: none;
  border-radius: 0;
}

:deep(.tox-toolbar__group) {
  padding-left: 0 !important;
  margin: 0 !important;
}

:deep(.tox-tbtn) {
  margin: 0 !important;
}

:deep(.tox .tox-edit-area::before) {
  display: none;
}

</style>
