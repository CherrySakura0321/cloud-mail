import { random } from './access';
import { callbackUrl } from './event-url';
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
	return !!(
		env.ws &&
		env.jwt_secret &&
		callbackUrl(env.mcp_events_relay) &&
		typeof env.mcp_events_key === 'string' &&
		env.mcp_events_key.length >= 32
	);
}
export async function post(env, id, { url, secret, old, until }, message) {
	if (!configured(env)) return { reason: 'unavailable' };
	const at = Date.now(),
		body = JSON.stringify(message);
	const mid = message.eventId || 'msg_verification_' + random();
	const ts = String(Math.floor(at / 1000));
	const signatures = [];
	for (const s of old && at < until ? [secret, old] : [secret]) {
		signatures.push('v1,' + encode(await sign(decode(s.slice(6)), mid + '.' + ts + '.' + body)));
	}
	const headers = { 'webhook-id': mid, 'webhook-timestamp': ts, 'webhook-signature': signatures.join(' '), 'X-MCP-Subscription-Id': id };
	const packet = JSON.stringify({ at, url, headers, body });
	// Only the operator-configured endpoint is fetched by the Worker.
	try {
		const response = await fetch(env.mcp_events_relay, {
			method: 'POST',
			redirect: 'manual',
			signal: AbortSignal.timeout(10000),
			headers: {
				'Content-Type': 'application/json',
				'X-Relay-Signature': encode(await sign(utf8.encode(env.mcp_events_key), 'relay.' + packet)),
			},
			body: packet,
		});
		if (!response.ok) return { reason: 'unavailable' };
		const result = await response.json();
		if (['invalid_url', 'timeout', 'challenge_failed'].includes(result?.reason)) return { reason: result.reason };
		if (Number.isInteger(result?.status)) return result;
		return { reason: 'unavailable' };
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
