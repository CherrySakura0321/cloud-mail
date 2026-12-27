import { defineStore } from 'pinia'
import { folderList } from '@/request/folder.js'

export const useFolderStore = defineStore('folder', {
    state: () => ({
        folders: [],
        loaded: false,
        requestVersion: 0,
    }),
    actions: {
        async refreshFolders() {
            const version = ++this.requestVersion
            const token = localStorage.getItem('token')
            const folders = await folderList()
            if (version === this.requestVersion && token === localStorage.getItem('token')) {
                this.folders = folders ?? []
                this.loaded = true
            }
        },
    },
})
