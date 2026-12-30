import { config } from '../server/config.js';
import { createEmbedder } from '../server/rag/embeddings.js';
import { buildIndex } from '../server/rag/index-builder.js';

const embedder = createEmbedder(config.embedding);
const index = await buildIndex({
  knowledgeDir: config.knowledgeDir,
  indexFile: config.indexFile,
  embedder,
  chunkSize: config.retrieval.chunkSize,
  chunkOverlap: config.retrieval.chunkOverlap
});

console.log(`索引构建完成: ${index.stats.documentCount} 篇文档 / ${index.stats.chunkCount} 个分块 / 词表 ${index.stats.vocabularySize}`);
console.log(`Embedding 模式: ${index.embedder.mode} (${index.embedder.dimensions} 维)`);
console.log(`索引文件: ${config.indexFile}`);
