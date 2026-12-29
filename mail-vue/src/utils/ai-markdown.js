import DOMPurify from 'dompurify'
import { Marked } from 'marked'
import { emailTextToHtml } from './email-html.js'

const markdown = new Marked({
    gfm: true,
    breaks: true,
    renderer: {
        html({ text, block }) {
            return block ? '<p>' + emailTextToHtml(text.trimEnd()) + '</p>' : emailTextToHtml(text)
        },
        image({ text }) {
            return emailTextToHtml(text)
        },
    },
})

export function aiMarkdownToHtml(text) {
    if (!text.trim()) return ''

    let html
    try {
        html = markdown.parse(text, { async: false })
    } catch {
        html = emailTextToHtml(text)
    }
    const fragment = DOMPurify.sanitize(html, {
        ALLOWED_TAGS: ['p', 'br', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'em',
            'ol', 'ul', 'li', 'blockquote', 'pre', 'code', 'a'],
        ALLOWED_ATTR: ['href', 'title', 'start'],
        ADD_URI_SAFE_ATTR: ['start'],
        ALLOWED_URI_REGEXP: /^(?:https?:\/\/|mailto:)/i,
        ALLOW_ARIA_ATTR: false,
        ALLOW_DATA_ATTR: false,
        RETURN_DOM_FRAGMENT: true,
    })

    for (const link of fragment.querySelectorAll('a[href]')) {
        link.setAttribute('target', '_blank')
        link.setAttribute('rel', 'noopener noreferrer')
    }
    const template = document.createElement('template')
    template.content.append(fragment)
    return template.innerHTML
}
