import { defineStore } from 'pinia'
import { EmailUnreadEnum } from '@/enums/email-enum.js'
import { emailDetail, emailMessage, emailMove, emailSetTags } from '@/request/email.js'

const DETAIL_LIMIT = 50
const DETAIL_TTL = 5 * 60 * 1000
const detailKey = (id, admin) => (admin ? 'admin:' : 'mail:') + Number(id)

export const useEmailStore = defineStore('email', {
    state: () => ({
        details: new Map(),
        detailRequests: new Map(),
        pendingRemovals: new Map(),
        pendingReads: new Map(),
        pendingMoves: new Map(),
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
        cachedDetail(emailId, allMail = false) {
            const item = this.details.get(detailKey(emailId, allMail))
            if (item?.token === localStorage.getItem('token') && item.expires > Date.now()) {
                return item.message
            }
            return null
        },
        clearDetails() {
            for (const { controller } of this.detailRequests.values()) controller.abort()
            this.detailRequests.clear()
            this.details.clear()
        },
        removeDetails(ids) {
            for (const id of ids) {
                for (const admin of [false, true]) {
                    const key = detailKey(id, admin)
                    this.detailRequests.get(key)?.controller.abort()
                    this.detailRequests.delete(key)
                    this.details.delete(key)
                }
            }
        },
        async loadDetail(emailId, allMail = false, mailbox, quiet = false) {
            const token = localStorage.getItem('token')
            if (!token) return null
            const key = detailKey(emailId, allMail)
            let message = this.cachedDetail(emailId, allMail)
            if (!message) {
                let pending = this.detailRequests.get(key)
                if (!pending || pending.token !== token) {
                    pending?.controller.abort()
                    const controller = new AbortController()
                    const promise = emailMessage(emailId, allMail, controller.signal, quiet)
                        .then(result => {
                            if (token !== localStorage.getItem('token') || controller.signal.aborted) return null
                            const message = { ...result, attList: result.attList ?? [] }
                            this.details.delete(key)
                            this.details.set(key, { message, token, expires: Date.now() + DETAIL_TTL })
                            if (this.details.size > DETAIL_LIMIT) this.details.delete(this.details.keys().next().value)
                            return message
                        }).finally(() => {
                            if (this.detailRequests.get(key)?.promise === promise) this.detailRequests.delete(key)
                        })
                    pending = { promise, controller, token }
                    this.detailRequests.set(key, pending)
                }
                message = await pending.promise
            }
            if (!message || token !== localStorage.getItem('token')) return null
            // A message opened through a mailbox route must still belong to that state.
            if (mailbox && !allMail && message.isDel !== (mailbox === 'trash' ? 2 : 0)) {
                return emailDetail(emailId, mailbox)
            }
            return message
        },
        updateMessages(ids, update) {
            const wanted = new Set(ids)
            const selected = this.contentData.email
            const cached = [...this.details.values()].map(item => item.message)
            const visible = [selected, ...cached, ...[this.emailScroll, this.starScroll, this.sendScroll, this.trashScroll].flatMap(scroll => scroll?.emailList ?? [])]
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
