// Opt in on the deployed Worker only. Local workerd has the same APIs but
// lacks Cloudflare's outbound IP protections. Never infer this from a request.
export function trustedHosts(env) {
	const policy = env.mcp_events;
	if (policy?.network !== 'cloudflare' || !Array.isArray(policy.hosts)) return [];
	const hosts = [];
	for (const name of policy.hosts) {
		if (typeof name !== 'string' || name.length > 253 || !/^[a-z0-9.-]+$/i.test(name)) return [];
		const host = name.toLowerCase();
		if (
			!host.includes('.') ||
			host.split('.').some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
			/(?:^|\.)(?:localhost|local|internal|home\.arpa|onion|\d+)$/.test(host)
		)
			return [];
		hosts.push(host);
	}
	return hosts;
}

export function callbackUrl(raw) {
	if (typeof raw !== 'string' || raw.length > 4096 || /[#\\\s\u0000-\u001f\u007f]/.test(raw)) return null;
	const authority = /^https:\/\/([a-z0-9.-]+)(?::443)?(?:[/?]|$)/i.exec(raw);
	if (!authority) return null;
	try {
		const u = new URL(raw);
		if (
			u.hostname !== authority[1].toLowerCase() ||
			u.port ||
			!u.hostname.includes('.') ||
			/^[\d.]+$/.test(u.hostname) ||
			u.hostname.endsWith('.') ||
			u.hostname.endsWith('.localhost')
		)
			return null;
		return u;
	} catch {
		return null;
	}
}
