import fs from 'node:fs';
import { tokenize } from './tokenizer.js';
import { cosineSimilarity } from './embeddings.js';
import { clamp, round } from '../utils.js';

function normalizeTerm(text) {
  return String(text || '').toLowerCase().replace(/\s+/g, '');
}

export class HybridRetriever {
  constructor({ index, embedder, retrievalConfig = {} }) {
    this.index = index;
    this.embedder = embedder;
    this.topK = retrievalConfig.topK ?? 6;
    this.minScore = retrievalConfig.minScore ?? 0.12;
    this.k1 = 1.5;
    this.b = 0.75;
  }

  static fromFile({ indexFile, embedder, retrievalConfig }) {
    const index = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
    return new HybridRetriever({ index, embedder, retrievalConfig });
  }

  stats() {
    return {
      ...this.index.stats,
      builtAt: this.index.builtAt,
      embedder: this.index.embedder,
      documents: this.index.documents.map((doc) => ({
        docId: doc.docId,
        title: doc.title,
        category: doc.category,
        locations: doc.locations,
        chunkCount: doc.chunkCount
      }))
    };
  }

  bm25(queryTokens, chunk) {
    if (!queryTokens.length) return 0;
    const totalChunks = this.index.chunks.length;
    const avgdl = this.index.stats.avgChunkLength || 1;
    let score = 0;
    for (const term of queryTokens) {
      const tf = chunk.tf[term] || 0;
      if (!tf) continue;
      const df = this.index.df[term] || 0;
      const idf = Math.log(1 + (totalChunks - df + 0.5) / (df + 0.5));
      const denominator = tf + this.k1 * (1 - this.b + this.b * (chunk.length / avgdl));
      score += idf * (tf * (this.k1 + 1)) / denominator;
    }
    return score;
  }

  async search(query, options = {}) {
    const topK = options.topK ?? this.topK;
    const minScore = options.minScore ?? this.minScore;
    const queryTokens = tokenize(query);
    const uniqueQueryTokens = [...new Set(queryTokens)];
    const queryEmbedding = await this.embedder.embed(query);
    const locationHints = new Set((options.locations || []).map(normalizeTerm).filter(Boolean));

    const scored = this.index.chunks.map((chunk) => {
      const bm25 = this.bm25(queryTokens, chunk);
      const vectorScore = clamp(cosineSimilarity(queryEmbedding, chunk.embedding), 0, 1);
      const chunkSearchText = normalizeTerm(`${chunk.docTitle}${chunk.section}${chunk.text}`);
      let matchedTerms = 0;
      for (const term of uniqueQueryTokens) {
        if (chunkSearchText.includes(normalizeTerm(term))) matchedTerms += 1;
      }
      const overlap = uniqueQueryTokens.length ? matchedTerms / uniqueQueryTokens.length : 0;

      let locationBoost = 0;
      if (locationHints.size) {
        const chunkLocations = [...(chunk.locations || []), chunk.docTitle, chunk.section].map(normalizeTerm);
        const exactLocation = [...locationHints].some((hint) => chunkLocations.some((loc) => loc.includes(hint) || hint.includes(loc)));
        if (exactLocation) locationBoost = 0.14;
        else if (chunk.category === '交通' || chunk.category === '行程') locationBoost = 0.03;
      }
      if (options.category && chunk.category === options.category) locationBoost += 0.06;

      return {
        chunk,
        bm25,
        vectorScore,
        overlap,
        locationBoost
      };
    });

    const maxBm25 = scored.reduce((max, item) => Math.max(max, item.bm25), 0) || 1;
    const ranked = scored.map((item) => {
      const lexical = item.bm25 / maxBm25;
      const score = 0.55 * lexical + 0.25 * item.vectorScore + 0.20 * item.overlap + item.locationBoost;
      return {
        id: item.chunk.id,
        docId: item.chunk.docId,
        docTitle: item.chunk.docTitle,
        category: item.chunk.category,
        section: item.chunk.section,
        tags: item.chunk.tags,
        locations: item.chunk.locations,
        text: item.chunk.text,
        score: round(score, 4),
        bm25: round(item.bm25, 3),
        lexical: round(lexical, 3),
        vectorScore: round(item.vectorScore, 3),
        overlap: round(item.overlap, 3),
        locationBoost: round(item.locationBoost, 3)
      };
    }).sort((a, b) => b.score - a.score);

    const thresholded = ranked.filter((item) => item.score >= minScore);
    const selected = (thresholded.length ? thresholded : ranked.slice(0, 3)).slice(0, topK);
    return {
      query,
      tokens: uniqueQueryTokens,
      results: selected,
      totalCandidates: ranked.length,
      aboveThreshold: thresholded.length
    };
  }
}
