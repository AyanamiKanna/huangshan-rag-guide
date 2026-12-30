import { fnv1a } from '../utils.js';
import { tokenizeForEmbedding } from './tokenizer.js';

export function hashEmbed(text, dimensions = 256) {
  const vector = new Array(dimensions).fill(0);
  const tokens = tokenizeForEmbedding(text);
  for (const token of tokens) {
    const hash = fnv1a(token);
    const index = hash % dimensions;
    const sign = (hash & 0x80000000) === 0 ? 1 : -1;
    vector[index] += sign;
  }
  let norm = 0;
  for (const value of vector) norm += value * value;
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < dimensions; i += 1) vector[i] /= norm;
  }
  return vector;
}

export function cosineSimilarity(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i += 1) dot += a[i] * b[i];
  return dot;
}

export function createEmbedder(embeddingConfig) {
  const dimensions = embeddingConfig.dimensions || 256;
  const remoteEnabled = Boolean(embeddingConfig.apiKey);

  async function remoteEmbed(texts) {
    const response = await fetch(`${embeddingConfig.baseUrl}/embeddings`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${embeddingConfig.apiKey}`
      },
      body: JSON.stringify({ model: embeddingConfig.model, input: texts })
    });
    if (!response.ok) throw new Error(`Embedding API ${response.status}`);
    const payload = await response.json();
    const rows = [...(payload.data || [])].sort((a, b) => a.index - b.index);
    return rows.map((row) => row.embedding);
  }

  return {
    dimensions,
    mode: remoteEnabled ? 'remote' : 'local-hash',
    async embedMany(texts) {
      if (remoteEnabled) {
        try {
          const vectors = await remoteEmbed(texts);
          if (vectors.length === texts.length) return vectors;
        } catch {
          // 远程 embedding 失败时自动降级到本地哈希向量，保证检索可用
        }
      }
      return texts.map((text) => hashEmbed(text, dimensions));
    },
    async embed(text) {
      const [vector] = await this.embedMany([text]);
      return vector;
    }
  };
}
