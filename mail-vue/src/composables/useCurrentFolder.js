import {computed} from 'vue'
import {useRoute} from 'vue-router'
import {useFolderStore} from '@/store/folder.js'

// 浏览器会把单独的 . 和 .. 当作相对路径，给它们和以 ~ 开头的名称加转义前缀。
function folderParam(name) {
    return name === '.' || name === '..' || name.startsWith('~') ? '~' + name : name
}

export function folderRoute(name) {
    return {name: 'folder', params: {folderName: folderParam(name)}}
}

export function useCurrentFolder() {
    const route = useRoute()
    const store = useFolderStore()
    return computed(() => {
        if (route.name === 'email-folder' || (route.name === 'content' && route.query.folder)) {
            return store.folders.find(item => String(item.folderId) === String(route.params.folderId ?? route.query.folder))
        }
        if (route.name === 'folder') return store.folders.find(item => folderParam(item.name) === route.params.folderName)
    })
}
