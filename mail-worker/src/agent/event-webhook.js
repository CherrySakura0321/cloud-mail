import { random } from './access';
import { callbackUrl, trustedHosts } from './event-url';
const utf8 = new TextEncoder();
const encode = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const decode = (s) => Uint8Array.from(atob(s), (x) => x.charCodeAt(0));
export function validSecret(s) {
	if (typeof s !== 'string' || !/^whsec_[a-zA-Z0-9+/]{32,86}={0,2}$/.test(s)) return false;
	try {
		const raw = decode(s.slice(6));
		return raw.length >= 24 && raw.length <= 64 && encode(raw) === s.slice(6);
	} catch {
		return false;
	}
}

async function sign(raw, input) {
	const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	return crypto.subtle.sign('HMAC', key, utf8.encode(input));
}
async function storageKey(env) {
	const raw = await sign(utf8.encode(env.jwt_secret), 'Cloud Mail event encryption v1');
	return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function seal(env, id, data) {
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const bytes = await crypto.subtle.encrypt(
		{ name: 'AES-GCM', iv, additionalData: utf8.encode(id) },
		await storageKey(env),
		utf8.encode(JSON.stringify(data)),
	);
	return encode(iv) + '.' + encode(bytes);
}
export async function open(env, { id, sealed }) {
	const [iv, body] = sealed.split('.');
	const bytes = await crypto.subtle.decrypt(
		{ name: 'AES-GCM', iv: decode(iv), additionalData: utf8.encode(id) },
		await storageKey(env),
		decode(body),
	);
	return JSON.parse(new TextDecoder().decode(bytes));
}
export class CallbackError extends Error {
	constructor(reason) {
		super();
		this.reason = reason;
	}
}
export function configured(env) {
	return !!(env.ws && env.jwt_secret && trustedHosts(env).length);
}

// The only response body we need is the verification echo. Bound decoded
// bytes even when the server omits Content-Length or sends compressed data.
async function challengeEcho(body) {
	if (!body) return;
	const reader = body.getReader();
	const bytes = new Uint8Array(4096);
	let size = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			if (size + value.byteLength > bytes.length) return;
			bytes.set(value, size);
			size += value.byteLength;
		}
		return JSON.parse(new TextDecoder().decode(bytes.subarray(0, size)))?.challenge;
	} catch {
		return;
	} finally {
		await reader.cancel().catch(() => {});
	}
}

export async function post(env, id, { url, secret, old, until }, message) {
	if (!configured(env)) return { reason: 'unavailable' };
	const target = callbackUrl(url);
	if (!target || !trustedHosts(env).includes(target.hostname)) return { reason: 'invalid_url' };
	const at = Date.now(),
		body = JSON.stringify(message);
	const mid = message.eventId || 'msg_verification_' + random();
	const ts = String(Math.floor(at / 1000));
	const signatures = [];
	for (const s of old && at < until ? [secret, old] : [secret]) {
		signatures.push('v1,' + encode(await sign(decode(s.slice(6)), mid + '.' + ts + '.' + body)));
	}
	const headers = { 'webhook-id': mid, 'webhook-timestamp': ts, 'webhook-signature': signatures.join(' '), 'X-MCP-Subscription-Id': id };
	// Deployed global fetch checks resolved IPs in Cloudflare's outbound proxy
	// and uses this hostname for TLS. Never override DNS, Host, or follow a 3xx.
	try {
		const response = await fetch(target.href, {
			method: 'POST',
			redirect: 'manual',
			signal: AbortSignal.timeout(10000),
			headers: { 'Content-Type': 'application/json', ...headers },
			body,
		});
		const { status } = response;
		if (message.type === 'verification' && response.ok) {
			return { status, challenge: await challengeEcho(response.body) };
		}
		await response.body?.cancel().catch(() => {});
		return { status };
	} catch {
		return { reason: 'timeout' };
	}
}

export async function verify(env, id, destination) {
	const challenge = random();
	const { status, reason, challenge: echo } = await post(env, id, destination, { type: 'verification', challenge });
	if (reason) throw new CallbackError(reason);
	if (status >= 200 && status < 300 && typeof echo === 'string' && echo.length === challenge.length) {
		const key = await crypto.subtle.importKey('raw', crypto.getRandomValues(new Uint8Array(32)), { name: 'HMAC', hash: 'SHA-256' }, false, [
			'sign',
			'verify',
		]);
		const mac = await crypto.subtle.sign('HMAC', key, utf8.encode(challenge));
		if (await crypto.subtle.verify('HMAC', key, mac, utf8.encode(echo))) return;
	}
	throw new CallbackError('challenge_failed');
}
