export async function* readEventData(body) {
	if (!body) throw new Error('Missing event stream');
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let buffer = '';
	let fields = [];
	let size = 0;

	function takeLine(line) {
		if (line === '') {
			const data = fields.length ? fields.join('\n') : undefined;
			fields = [];
			size = 0;
			return data;
		}
		if (line === 'data' || line.startsWith('data:')) {
			const value = line.slice(5);
			const field = value.startsWith(' ') ? value.slice(1) : value;
			size += field.length + 1;
			if (size > 262144) throw new Error('Event is too large');
			fields.push(field);
		}
	}

	try {
		while (true) {
			const { done, value } = await reader.read();
			buffer += decoder.decode(value, { stream: !done });
			let end = buffer.search(/[\r\n]/);
			while (end >= 0) {
				if (!done && end === buffer.length - 1 && buffer[end] === '\r') break;
				const data = takeLine(buffer.slice(0, end));
				buffer = buffer.slice(end + (buffer.slice(end, end + 2) === '\r\n' ? 2 : 1));
				if (data !== undefined) yield data;
				end = buffer.search(/[\r\n]/);
			}
			if (done) break;
			if (buffer.length > 262144) throw new Error('Event line is too large');
		}
		if (buffer) takeLine(buffer);
		const last = takeLine('');
		if (last !== undefined) yield last;
	} finally {
		await reader.cancel().catch(() => {});
		reader.releaseLock();
	}
}
