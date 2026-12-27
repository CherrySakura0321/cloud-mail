import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';

export function normalizeDomainList(value) {
	if (!value) throw new BizError(t('noDomainVariable'));
	let domains;
	try {
		domains = typeof value === 'string' ? JSON.parse(value) : value;
	} catch {
		throw new BizError(t('notJsonDomain'));
	}
	if (!Array.isArray(domains) || domains.some(item => typeof item !== 'string' || !item.trim())) {
		throw new BizError(t('notJsonDomain'));
	}
	return domains.map(item => item.trim().toLowerCase());
}

const domainUtils = {
	toOssDomain(domain) {

		if (!domain) {
			return null
		}

		if (!domain.startsWith('http')) {
			return 'https://' + domain
		}

		if (domain.endsWith("/")) {
			domain = domain.slice(0, -1);
		}

		return domain
	}
}

export default  domainUtils
