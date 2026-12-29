// Shared by the Worker and the TLS dialer. DNS validation belongs at dial time.
export function callbackUrl(raw) {
	if (typeof raw !== 'string' || raw.length > 4096 || !/^https:\/\//i.test(raw) || /[#\\\s\u0000-\u001f]/.test(raw)) return null;
	try {
		const u = new URL(raw);
		if (
			u.username ||
			u.password ||
			!u.hostname.includes('.') ||
			!/^[a-z0-9.-]+$/.test(u.hostname) ||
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
