import i18next from 'i18next';
import { AsyncLocalStorage } from 'node:async_hooks';
import zh from './zh.js'
import en from './en.js'
import app from '../hono/hono';

const translations = new AsyncLocalStorage();

const resources = {
	en: {
		translation: en
	},
	zh: {
		translation: zh,
	},
};

i18next.init({
	lng: 'en',
	fallbackLng: 'en',
	resources,
});

export function translateRequest(c, next, defaultLanguage='en') {
	const lang = c.req.header('accept-language')?.split(',')[0].split(';')[0].trim().split('-')[0].toLowerCase();
	return translations.run(i18next.getFixedT((lang||defaultLanguage) === 'zh' ? 'zh' : 'en'), next);
}
app.use('*',(c,next)=>translateRequest(c,next));

export const t = (key, values) => (translations.getStore() ?? i18next.t)(key, values);

export default i18next;
