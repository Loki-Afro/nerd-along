export type ArticleBlock = {
  kind: 'paragraph' | 'heading' | 'list';
  text: string;
  level?: number;
};

const abbreviations = new Set(['bzw', 'ca', 'dr', 'etc', 'hrsg', 'jr', 'mr', 'mrs', 'ms', 'nr', 'prof', 'sr', 'st', 'usw', 'vgl', 'vol']);

function paragraphs(text: string) {
  const result: string[] = [];
  let start = 0;
  const endings = /[.!?]["'”’»)]*\s+(?=[\p{Lu}\p{N}„“"«])/gu;
  for (const match of text.matchAll(endings)) {
    if (match[0].startsWith('.')) {
      const word = text.slice(Math.max(0, match.index - 16), match.index).match(/([\p{L}\p{N}]+)$/u)?.[1] ?? '';
      // Keep initials, short abbreviations, and German ordinal dates with the following words.
      if (word.length === 1 || abbreviations.has(word.toLowerCase()) || /^\d{1,2}$/.test(word)) continue;
    }
    const end = match.index + match[0].length;
    if (end - start < 500) continue;
    result.push(text.slice(start, end).trim());
    start = end;
  }
  const remainder = text.slice(start).trim();
  if (remainder) result.push(remainder);
  return result;
}

export function articleBlocks(body: string): ArticleBlock[] {
  return body.replace(/\r\n?/g, '\n').split('\n').flatMap(line => {
    const text = line.trim();
    if (!text) return [];
    const heading = /^(={2,6})\s*(.+?)\s*\1$/.exec(text) ?? /^(#{1,6})\s+(.+)$/.exec(text);
    if (heading) return [{ kind: 'heading', text: heading[2], level: Math.min(heading[1].length, 3) } as ArticleBlock];
    if (/^(?:[-*•]|\d{1,2}[.)])\s+/.test(text)) return [{ kind: 'list', text } as ArticleBlock];
    return paragraphs(text).map(text => ({ kind: 'paragraph' as const, text }));
  });
}

export function articleTextParts(text: string): (string | { text: string; url: string })[] {
  const result: (string | { text: string; url: string })[] = [];
  let start = 0;
  for (const match of text.matchAll(/https?:\/\/[^\s<>"']+/gu)) {
    let url = match[0].replace(/[.,;:!?]+$/, '');
    while (url.endsWith(')') && url.split(')').length > url.split('(').length) url = url.slice(0, -1);
    result.push(text.slice(start, match.index), { text: url, url });
    start = match.index + url.length;
  }
  result.push(text.slice(start));
  return result;
}
