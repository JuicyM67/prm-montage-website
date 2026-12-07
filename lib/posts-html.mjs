import sanitizeHtml from 'sanitize-html';

// Brödtexten sparas som HTML från editorn. Den tvättas både när den sparas och när sidan byggs.
const isExternal = (href) => /^https?:\/\//i.test(href) && !/^https?:\/\/(www\.)?prmmontage\.se(\/|$)/i.test(href);

export function cleanHtml(html) {
  return sanitizeHtml(String(html ?? ''), {
    allowedTags: ['h2', 'h3', 'p', 'ul', 'ol', 'li', 'strong', 'em', 'a', 'blockquote', 'br'],
    allowedAttributes: { a: ['href', 'target', 'rel'] },
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    transformTags: {
      b: 'strong',
      i: 'em',
      h1: 'h2',
      a: (tagName, attribs) => {
        const href = attribs.href ?? '';
        return { tagName, attribs: isExternal(href) ? { href, target: '_blank', rel: 'noopener' } : { href } };
      },
    },
  }).trim();
}

// Länkar till poster som inte är publicerade än blir vanlig text, så att sajten aldrig får döda länkar.
// Länken kommer tillbaka av sig själv i bygget efter att målet publicerats.
export function unlinkUnpublished(html, liveSlugs) {
  return html.replace(/<a href="\/montageladan\/([a-z0-9-]+)[^"]*">([\s\S]*?)<\/a>/g, (all, slug, text) => (liveSlugs.has(slug) ? all : text));
}
