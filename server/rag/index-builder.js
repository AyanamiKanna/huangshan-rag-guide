import fs from 'node:fs';
import path from 'node:path';
import { chunkDocument } from './chunker.js';
import { tokenize, termFrequency } from './tokenizer.js';
import { nowIso, round } from '../utils.js';

export function loadKnowledgeDocs(knowledgeDir) {
  if (!fs.existsSync(knowledgeDir)) return [];
  return fs.readdirSync(knowledgeDir)
    .filter((name) => name.toLowerCase().endsWith('.md'))
    .sort()
    .map((filename) => ({
      filename,
      raw: fs.readFileSync(path.join(knowledgeDir, filename), 'utf8')
    }));
}

export async function buildIndex({ knowledgeDir, indexFile, embedder, chunkSize = 260, chunkOverlap = 40 }) {
  const docs = loadKnowledgeDocs(knowledgeDir);
  if (!docs.length) throw new Error(`知识库为空: ${knowledgeDir}`);

  const documentSummaries = [];
  const chunks = [];

  for (const doc of docs) {
    const parsed = chunkDocument(doc, { chunkSize, chunkOverlap });
    documentSummaries.push({
      docId: parsed.docId,
      title: parsed.title,
      category: parsed.category,
      tags: parsed.tags,
      locations: parsed.locations,
      filename: doc.filename,
      chunkCount: parsed.chunks.length
    });
    chunks.push(...parsed.chunks);
  }

  const batchSize = 32;
  for (let i = 0; i < chunks.length; i += batchSize) {
    const batch = chunks.slice(i, i + batchSize);
    const vectors = await embedder.embedMany(batch.map((chunk) => `${chunk.docTitle} ${chunk.section} ${chunk.text}`));
    batch.forEach((chunk, idx) => {
      const tokens = tokenize(`${chunk.docTitle} ${chunk.section} ${chunk.text}`);
      chunk.tokens = tokens;
      chunk.tf = Object.fromEntries(termFrequency(tokens));
      chunk.length = tokens.length;
      chunk.embedding = vectors[idx].map((value) => round(value, 5));
    });
  }

  const df = {};
  for (const chunk of chunks) {
    for (const term of new Set(chunk.tokens)) df[term] = (df[term] || 0) + 1;
  }
  const totalLength = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const index = {
    version: 1,
    builtAt: nowIso(),
    embedder: { mode: embedder.mode, dimensions: embedder.dimensions },
    stats: {
      documentCount: documentSummaries.length,
      chunkCount: chunks.length,
      vocabularySize: Object.keys(df).length,
      avgChunkLength: round(totalLength / chunks.length, 2)
    },
    documents: documentSummaries,
    df,
    chunks
  };

  if (indexFile) {
    fs.mkdirSync(path.dirname(indexFile), { recursive: true });
    fs.writeFileSync(indexFile, JSON.stringify(index), 'utf8');
  }
  return index;
}
