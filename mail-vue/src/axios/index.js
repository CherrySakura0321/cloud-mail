import axios from 'axios';
import router from '@/router';
import i18n from '@/i18n/index.js';
import { useSettingStore } from '@/store/setting.js';
import { clearClientSession } from '@/utils/client-session.js';

const http = axios.create({ baseURL: import.meta.env.VITE_BASE_URL });

http.interceptors.request.use(config => {
    const token = localStorage.getItem('token');
    if (token) config.headers.Authorization = token;
    config.headers['accept-language'] = useSettingStore().lang;
    return config;
});

http.interceptors.response.use(async response => {
    let data = response.data;
    if (response.config.responseType === 'stream') {
        if (response.headers['content-type']?.startsWith('text/event-stream')) return data;
        data = await new Response(data).json().catch(() => null);
    }
    if (data?.code === 200) return data.data;

    const error = data ?? { code: response.status, message: i18n.global.t('reqFailErrorMsg') };
    if (error.code === 401 && response.config.headers.Authorization === localStorage.getItem('token')) {
        clearClientSession();
        void router.replace({ name: 'login' });
    }
    if (!response.config.noMsg) {
        ElMessage({ message: error.message, type: error.code === 403 ? 'warning' : 'error', plain: true, grouping: true });
    }
    throw error;
}, error => {
    if (axios.isCancel(error)) return Promise.reject(error);
    if (error.response?.status === 401 && error.config?.headers?.Authorization === localStorage.getItem('token')) {
        clearClientSession();
        void router.replace({ name: 'login' });
    }
    if (error.response?.status === 403) {
        const denied = { code: 403, message: error.response.data?.message ?? i18n.global.t('unauthorized') };
        if (!error.config?.noMsg) ElMessage({ message: denied.message, type: 'warning', plain: true, grouping: true });
        return Promise.reject(denied);
    }
    if (error.config?.noMsg) return Promise.reject(error);
    let key = 'reqFailErrorMsg';
    if (error.code === 'ERR_NETWORK') key = 'networkErrorMsg';
    else if (['ECONNABORTED', 'ETIMEDOUT'].includes(error.code)) key = 'timeoutErrorMsg';
    else if (error.response) key = 'serverBusyErrorMsg';
    ElMessage({ message: i18n.global.t(key), type: 'error', plain: true, grouping: true });
    return Promise.reject(error);
});

export default http;
