    import { defineStore } from 'pinia'

export const useAccountStore = defineStore('account', {
    state: () => ({
        agentAdd: 0,
        agentCreated: null,
        currentAccountId: 0,
        currentAccount: {}
    })
})