import http from '@/axios/index.js';
import i18n from '@/i18n/index.js';
import { readEventData } from '../../../shared/sse.mjs';

export function aiChat(params, { onMessage, onDone, onError }) {
    const controller = new AbortController();
    const { signal } = controller;

    async function stream() {
        const body = await http.post('/ai/chat', params, {
            adapter: 'fetch', responseType: 'stream', noMsg: true, timeout: 50000, signal
        });
        for await (const data of readEventData(body)) {
            if (signal.aborted) return;
            if (data === '[DONE]') {
                onDone?.();
                return;
            }
            const event = JSON.parse(data);
            if (event.error) throw new Error(event.error);
            if (typeof event.content === 'string') onMessage?.(event.content);
        }
        throw new Error(i18n.global.t('aiStreamInterrupted'));
    }
    stream().catch(error => {
        if (!signal.aborted) onError?.(error.message || i18n.global.t('aiStreamInterrupted'));
    });
    return controller;
}

export function aiClassify(emailId) {
    return http.post('/ai/classify', { emailId });
}

export function aiTagEmail(emailId) {
    return http.post('/ai/tag', { emailId });
}
