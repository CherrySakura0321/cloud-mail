// Node 24, behind an operator-controlled HTTPS endpoint. Never log the request.
import { createServer } from 'node:http';
import { request } from 'node:https';
import { BlockList } from 'node:net';
import { lookup } from 'node:dns/promises';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { callbackUrl } from '../src/agent/event-url.js';

const reserved = new BlockList();
for (const cidr of [
	'0.0.0.0/8',
	'10.0.0.0/8',
	'100.64.0.0/10',
	'127.0.0.0/8',
	'168.63.129.16/32',
	'169.254.0.0/16',
	'172.16.0.0/12',
	'192.0.0.0/24',
	'192.0.2.0/24',
	'192.88.99.0/24',
	'192.168.0.0/16',
	'198.18.0.0/15',
	'198.51.100.0/24',
	'203.0.113.0/24',
	'224.0.0.0/3',
	'2001::/23',
	'2001:db8::/32',
	'2002::/16',
	'3fff::/20',
]) {
	const [ip, prefix] = cidr.split('/');
	reserved.addSubnet(ip, +prefix, ip.includes(':') ? 'ipv6' : 'ipv4');
}
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
function isPublic({ address, family }) {
	if (family === 6) return globalV6.check(address, 'ipv6') && !reserved.check(address, 'ipv6');
	return family === 4 && !reserved.check(address, 'ipv4');
}

async function read(stream, limit) {
	let n = 0;
	const chunks = [];
	for await (const chunk of stream) {
		if ((n += chunk.length) > limit) throw Error();
		chunks.push(chunk);
	}
	return Buffer.concat(chunks);
}

export async function forward({ url, headers, body }, resolve = lookup, dial = request) {
	const u = callbackUrl(url);
	if (!u) return { reason: 'invalid_url' };
	const signal = AbortSignal.timeout(8000);
	const addresses = await Promise.race([
		resolve(u.hostname, { all: true, verbatim: true }),
		new Promise((_, reject) => {
			signal.addEventListener('abort', () => reject(signal.reason), { once: true });
		}),
	]);
	if (!addresses.length || !addresses.every(isPublic)) return { reason: 'invalid_url' };
	signal.throwIfAborted();
	const verification = JSON.parse(body).type === 'verification';
	return new Promise((done, fail) => {
		// Literal IP disables re-resolution. No global agent, HTTP proxy, pooling or redirect handling.
		const req = dial(
			{
				hostname: addresses[0].address,
				port: u.port || 443,
				servername: u.hostname,
				rejectUnauthorized: true,
				method: 'POST',
				path: u.pathname + u.search,
				agent: false,
				signal,
				headers: {
					Host: u.host,
					'Content-Type': 'application/json',
					'webhook-id': headers['webhook-id'],
					'webhook-timestamp': headers['webhook-timestamp'],
					'webhook-signature': headers['webhook-signature'],
					'X-MCP-Subscription-Id': headers['X-MCP-Subscription-Id'],
				},
			},
			async (res) => {
				const status = res.statusCode;
				try {
					if (verification && status >= 200 && status < 300) {
						const { challenge } = JSON.parse((await read(res, 4096)).toString());
						if (typeof challenge === 'string' && challenge.length <= 128) return done({ status, challenge });
					}
					done({ status });
				} catch {
					done({ reason: 'challenge_failed' });
				} finally {
					res.destroy();
				}
			},
		);
		req.once('error', fail);
		req.end(body);
	});
}

export function relay(key, send = forward) {
	if (!key || key.length < 32) throw Error('Set mcp_events_key');
	return async (req, res) => {
		try {
			if (req.method !== 'POST' || req.url !== '/deliver') throw Error();
			const data = await read(req, 16384);
			const expected = createHmac('sha256', key).update('relay.').update(data).digest();
			const received = Buffer.from(req.headers['x-relay-signature'] || '', 'base64');
			if (received.length !== expected.length || !timingSafeEqual(expected, received)) throw Error();
			const packet = JSON.parse(data);
			if (!Number.isSafeInteger(packet.at) || Math.abs(Date.now() - packet.at) > 30000) throw Error();
			const result = await send(packet).catch(() => ({ reason: 'timeout' }));
			res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
			res.end(JSON.stringify(result));
		} catch {
			res.writeHead(400);
			res.end();
		}
	};
}
if (import.meta.main) createServer({ requestTimeout: 10000 }, relay(process.env.mcp_events_key)).listen(8789, '127.0.0.1');
