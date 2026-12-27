import { defineStore } from 'pinia'
import { tagList } from '@/request/tag.js'

export const useTagStore = defineStore('tag', {
    state: () => ({
        tags: [],
        requestVersion: 0,
    }),
    actions: {
        async refreshTags() {
            const version = ++this.requestVersion
            const token = localStorage.getItem('token')
            const tags = await tagList()
            if (version === this.requestVersion && token === localStorage.getItem('token')) this.tags = tags ?? []
        },
    },
})
