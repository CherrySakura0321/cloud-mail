import DOMPurify from 'dompurify'

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName !== 'A' || node.getAttribute('target')?.toLowerCase() !== '_blank') return
    const rel = new Set((node.getAttribute('rel') || '').split(/\s+/).filter(Boolean))
    rel.add('noopener')
    rel.add('noreferrer')
    node.setAttribute('rel', [...rel].join(' '))
})

export function sanitizeEmailHtml(html, { returnDom = false } = {}) {
    return DOMPurify.sanitize(html || '', {
        RETURN_DOM: returnDom,
        WHOLE_DOCUMENT: true,
        ADD_ATTR: ['target'],
    })
}

export function emailTextFromHtml(html) {
    const template = document.createElement('template')
    template.innerHTML = html ?? ''
    for (const node of template.content.querySelectorAll('script, style, title')) node.remove()
    for (const node of template.content.querySelectorAll('br')) node.replaceWith('\n')
    for (const node of template.content.querySelectorAll('div, p, li, tr, blockquote, h1, h2, h3, h4, h5, h6, pre')) node.append('\n')
    return template.content.textContent.trim()
}

export function emailTextToHtml(text) {
    const element = document.createElement('div')
    element.textContent = text ?? ''
    return element.innerHTML.replace(/\r\n?|\n/g, '<br>')
}
