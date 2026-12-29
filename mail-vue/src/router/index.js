import {createRouter, createWebHistory} from 'vue-router'
import NProgress from 'nprogress';
import {useUiStore} from "@/store/ui.js";
import {useSettingStore} from "@/store/setting.js";
import {cvtR2Url} from "@/utils/convert.js";

import {useEmailStore} from '@/store/email.js'

const routes = [
    {
        path: '/',
        name: 'layout',
        redirect: '/inbox',
        component: () => import('@/layout/index.vue'),
        children: [
            {
                path: '/agent-consent',
                name: 'agent-consent',
                props: {consent:true},
                component: () => import('@/components/AgentPanel.vue'),
                meta: { title: 'AI 智能体', name: 'agent-consent' }
            },
            {
                path: '/inbox',
                name: 'email',
                component: () => import('@/views/email/index.vue'),
                meta: {
                    title: 'inbox',
                    name: 'email',
                    menu: true
                }
            },
            {
                path: '/sent',
                name: 'send',
                component: () => import('@/views/send/index.vue'),
                meta: { title: 'sent', name: 'send', menu: true }
            },
            {
                path: '/drafts',
                name: 'draft',
                component: () => import('@/views/draft/index.vue'),
                meta: { title: 'drafts', name: 'draft', menu: true }
            },
            {
                path: '/folders/:folderName',
                name: 'folder',
                component: () => import('@/views/email/index.vue'),
                meta: { title: 'folders', name: 'folder', menu: true }
            },
            {
                path: '/:mailbox(inbox|starred|sent|all-mail|trash|folder|tag)/messages/:emailId?',
                name: 'content',
                component: () => import('@/views/content/index.vue'),
                meta: {
                    title: 'message',
                    name: 'content',
                    menu: false
                }
            },
            {
                path: '/folder-manage',
                name: 'folder-manage',
                component: () => import('@/views/folder/index.vue'),
                meta: { title: 'folderManage' }
            },
            {
                path: '/tag-manage',
                name: 'tag-manage',
                component: () => import('@/views/tag/index.vue'),
                meta: { title: 'tagManage' }
            },
            {
                path: '/settings',
                name: 'setting',
                component: () => import('@/views/setting/index.vue'),
                meta: {
                    title: 'settings',
                    name: 'setting',
                    menu: true
                }
            },
            {
                path: '/trash',
                name: 'trash',
                component: () => import('@/views/trash/index.vue'),
                meta: { title: 'trash', name: 'trash', menu: true }
            },
            {
                path: '/starred',
                name: 'star',
                component: () => import('@/views/star/index.vue'),
                meta: {
                    title: 'starred',
                    name: 'star',
                    menu: true
                }
            },
            {
                path: '/analysis',
                name: 'analysis',
                component: () => import('@/views/analysis/index.vue'),
                meta: {
                    title: 'analytics',
                    name: 'analysis',
                    menu: true
                }
            },
            {
                path: '/email-folder/:folderId',
                name: 'email-folder',
                component: () => import('@/views/email/index.vue'),
                meta: {
                    title: 'folders',
                    name: 'email-folder',
                    menu: true
                }
            },
            {
                path: '/email-tag/:tagId',
                name: 'email-tag',
                component: () => import('@/views/email/index.vue'),
                meta: {
                    title: 'allTags',
                    name: 'email-tag',
                    menu: true
                }
            },
        ]

    },
    {
        path: '/messages',
        redirect: '/inbox/messages'
    },
    {
        path: '/login',
        name: 'login',
        component: () => import('@/views/login/index.vue')
    },
    {
        path: '/test',
        name: 'test',
        component: () => import('@/views/test/index.vue')
    },
    {
        path: '/:pathMatch(.*)*',
        name: '404',
        component: () => import('@/views/404/index.vue')
    }
]


const router = createRouter({
    history: createWebHistory(import.meta.env.BASE_URL),
    routes
})

NProgress.configure({
    showSpinner: false,   // 不显示旋转图标
    trickleSpeed: 50,    // 自动递增速度
    minimum: 0.1          // 最小百分比
});

let timer
let first = true

router.beforeEach((to, from, next) => {

    if (timer) {
        clearTimeout(timer)
    }

    if (!first) {
        timer = setTimeout(() => {
            NProgress.start()
        }, 100)
    }

    const token = localStorage.getItem('token')

    if (!token && !to.path.startsWith('/login')) {
        if (to.name === 'agent-consent' && /^[a-f0-9]{64}$/.test(to.query.flow)) sessionStorage.setItem('agentFlow',to.query.flow)
        return next({name: 'login'})
    }

    if (!token && to.path.startsWith('/login')) {
        useEmailStore().clearDetails()
        loadBackground(next)
        return
    }

    if (token && to.path.startsWith('/login')) {
        return next({ name: 'email' })
    }

    next()

})

function loadBackground(next) {

    const settingStore = useSettingStore();

    if (settingStore.settings.background) {

        const src = cvtR2Url(settingStore.settings.background);

        const img = new Image();
        const finish = () => {
            clearTimeout(backgroundTimer)
            img.onload = null
            img.onerror = null
            next()
        }
        const backgroundTimer = setTimeout(finish, 3000)
        img.onload = finish
        img.onerror = finish
        img.src = src

    } else {
        next()
    }

}

router.afterEach((to) => {

    clearTimeout(timer)
    if (first) {
        removeLoading()
    } else {
        NProgress.done();
    }

    const uiStore = useUiStore()
    if (to.meta.menu) {
        if (['content', 'email', 'send'].includes(to.meta.name)) {
            uiStore.accountShow = window.innerWidth > 767;
        } else {
            uiStore.accountShow = false
        }
    }

    if (window.innerWidth < 1025) {
        uiStore.asideShow = false
    }

    first = false
})

function removeLoading() {
    const doc = document.getElementById('loading-first');
    if (!doc) {
        return;
    }

    doc.remove()
}

export default router
