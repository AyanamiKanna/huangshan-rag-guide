import { splitSentences } from '../utils.js';

function parseList(value) {
  const trimmed = value.trim().replace(/^\[/, '').replace(/\]$/, '');
  if (!trimmed) return [];
  return trimmed.split(/[,，]/).map((item) => item.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
}

export function parseFrontmatter(raw) {
  const text = String(raw ?? '').replace(/\r\n/g, '\n');
  const meta = {};
  let body = text;
  if (text.startsWith('---\n')) {
    const end = text.indexOf('\n---', 4);
    if (end !== -1) {
      const header = text.slice(4, end);
      body = text.slice(end + 4).replace(/^\n+/, '');
      for (const line of header.split('\n')) {
        const idx = line.indexOf(':');
        if (idx <= 0) continue;
        const key = line.slice(0, idx).trim();
        const value = line.slice(idx + 1).trim();
        if (value.startsWith('[') && value.endsWith(']')) meta[key] = parseList(value);
        else meta[key] = value;
      }
    }
  }
  return { meta, body };
}

function splitLongSection(text, chunkSize, overlap) {
  const sentences = splitSentences(text);
  const chunks = [];
  let current = '';
  for (const sentence of sentences) {
    if (!current) {
      current = sentence;
      continue;
    }
    if (current.length + sentence.length <= chunkSize) {
      current += sentence;
    } else {
      chunks.push(current.trim());
      const tail = current.slice(Math.max(0, current.length - overlap));
      current = (tail + sentence).trim();
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

export function chunkDocument(doc, { chunkSize = 260, chunkOverlap = 40 } = {}) {
  const { meta, body } = parseFrontmatter(doc.raw);
  const title = meta.title || doc.filename.replace(/\.md$/i, '');
  const category = meta.category || '通用';
  const tags = Array.isArray(meta.tags) ? meta.tags : [];
  const locations = Array.isArray(meta.locations) ? meta.locations : [];
  const docId = meta.id || doc.filename.replace(/\.md$/i, '');

  const sections = [];
  const lines = body.split('\n');
  let currentTitle = '导语';
  let buffer = [];
  const flush = () => {
    const content = buffer.join('\n').trim();
    if (content) sections.push({ section: currentTitle, content });
    buffer = [];
  };
  for (const line of lines) {
    const heading = line.match(/^##\s+(.+?)\s*$/);
    if (heading) {
      flush();
      currentTitle = heading[1].trim();
    } else {
      buffer.push(line);
    }
  }
  flush();

  const chunks = [];
  let sectionIndex = 0;
  for (const section of sections) {
    sectionIndex += 1;
    const parts = section.content.length <= chunkSize
      ? [section.content]
      : splitLongSection(section.content, chunkSize, chunkOverlap);
    parts.forEach((text, partIndex) => {
      chunks.push({
        id: `${docId}#s${String(sectionIndex).padStart(2, '0')}-c${String(partIndex + 1).padStart(2, '0')}`,
        docId,
        docTitle: title,
        category,
        section: section.section,
        tags,
        locations,
        text: text.replace(/\s+\n/g, '\n').trim()
      });
    });
  }
  return { docId, title, category, tags, locations, chunks };
}
