import test from 'node:test';
import assert from 'node:assert/strict';
import { config } from '../server/config.js';
import { createEmbedder } from '../server/rag/embeddings.js';
import { HybridRetriever } from '../server/rag/retriever.js';
import { tokenize } from '../server/rag/tokenizer.js';

const embedder = createEmbedder(config.embedding);
const retriever = HybridRetriever.fromFile({
  indexFile: config.indexFile,
  embedder,
  retrievalConfig: config.retrieval
});

test('索引包含 10 篇黄山专题文档与足够分块', () => {
  const stats = retriever.stats();
  assert.equal(stats.documentCount, 10);
  assert.ok(stats.chunkCount >= 60);
  assert.ok(stats.vocabularySize > 1000);
});

test('中文分词同时产生单字与双字词', () => {
  const tokens = tokenize('光明顶到排云亭怎么走');
  assert.ok(tokens.includes('光'));
  assert.ok(tokens.includes('光明'));
  assert.ok(tokens.includes('排云'));
});

test('路线问题命中飞来石/路线相关分块并带位置加权', async () => {
  const result = await retriever.search('从光明顶到排云亭怎么走，要多久', {
    locations: ['光明顶', '排云亭'],
    topK: 5
  });
  assert.ok(result.results.length > 0);
  const titles = result.results.map((item) => `${item.docTitle}${item.section}`);
  assert.ok(titles.some((title) => title.includes('飞来石') || title.includes('路线')));
  assert.ok(result.results.some((item) => item.locationBoost > 0));
  assert.ok(result.results[0].score > 0.3);
});

test('老人亲子路线问题命中轻松路线分块', async () => {
  const result = await retriever.search('带老人游黄山路线怎么安排', { topK: 4 });
  assert.match(result.results[0].text + result.results[0].section, /老人|长辈|亲子|轻松/);
});

test('门票问题命中门票与预约分块', async () => {
  const result = await retriever.search('黄山门票多少钱，需要预约吗', { topK: 5 });
  const combined = result.results.map((item) => `${item.section}${item.text}`).join(' ');
  assert.match(combined, /旺季|淡季|预约|190|150/);
});

test('天气安全类问题命中安全或天气分块', async () => {
  const result = await retriever.search('下雨天能去西海大峡谷吗', { topK: 5 });
  const combined = result.results.map((item) => `${item.docTitle}${item.section}${item.text}`).join(' ');
  assert.match(combined, /临时关闭|雨雪|雷雨|安全/);
});
