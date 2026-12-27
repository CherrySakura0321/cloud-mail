import { defineStore } from 'pinia'
import { EmailUnreadEnum } from '@/enums/email-enum.js'
import { sanitizeEmailHtml } from '@/utils/email-html.js'
import { emailDetail, emailMove, emailSetTags } from '@/request/email.js'
import { allEmailDetail } from '@/request/all-email.js'

export const useEmailStore = defineStore('email', {
    state: () => ({
        mailChange: null,
        trashScroll: null,
        mailboxSearches: {},
        starScroll: null,
        emailScroll: null,
        sendScroll: null,
        cancelStarEmailId: 0,
        addStarEmailId: 0,
        contentData: { email: null },
        organizationRevision: 0,
        searchParams: { text: '', type: 'subject', startDate: '', endDate: '' },
    }),
    actions: {
        mailboxSearch(key) {
            const store = this
            const empty = { text: '', type: 'subject', startDate: '', endDate: '' }
            return {
                get searchParams() { return store.mailboxSearches[key] ?? empty },
                setSearchParams(params) { store.mailboxSearches[key] = { ...this.searchParams, ...params } }
            }
        },
        setSearchParams(params) {
            this.searchParams = { ...this.searchParams, ...params }
        },
        async loadDetail(emailId, allMail = false, mailbox) {
            const token = localStorage.getItem('token')
            const message = await (allMail ? allEmailDetail(emailId) : emailDetail(emailId, mailbox))
            if (token !== localStorage.getItem('token')) return null
            return {
                ...message,
                content: message.content ? sanitizeEmailHtml(message.content) : '',
                attList: message.attList ?? [],
            }
        },
        updateMessages(ids, update) {
            const wanted = new Set(ids)
            const selected = this.contentData.email
            const visible = [selected, ...[this.emailScroll, this.starScroll, this.sendScroll, this.trashScroll].flatMap(scroll => scroll?.emailList ?? [])]
            for (const message of new Set(visible)) {
                if (message && wanted.has(message.emailId)) update(message)
            }
        },
        markListRead(emailId, unread = EmailUnreadEnum.READ) {
            this.updateMessages([emailId], message => { message.unread = unread })
        },
        applyFolder(ids, folderId) {
            this.updateMessages(ids, message => { message.folderId = folderId || null })
            this.organizationRevision++
        },
        applyTags(ids, tags, mode) {
            this.updateMessages(ids, message => {
                const current = new Map((message.tagList ?? []).map(tag => [tag.tagId, tag]))
                for (const tag of tags) {
                    if (mode === 'remove') current.delete(tag.tagId)
                    else current.set(tag.tagId, { tagId: tag.tagId, tagName: tag.name, tagColor: tag.color })
                }
                message.tagList = [...current.values()]
            })
            this.organizationRevision++
        },
        async moveMessages(ids, folderId) {
            const moved = await emailMove(ids, folderId ?? 0)
            this.applyFolder(moved, folderId)
            this.mailChange = { action: 'moveToFolder', ids: moved, folderId }
            return moved
        },
        async changeTags(ids, tags, mode) {
            await emailSetTags(ids, tags.map(tag => tag.tagId), mode)
            this.applyTags(ids, tags, mode)
        },
    },
})
