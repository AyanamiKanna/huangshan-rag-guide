import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/index.js';
import { config } from '../server/config.js';
import { createEmbedder } from '../server/rag/embeddings.js';
import { HybridRetriever } from '../server/rag/retriever.js';
import { RagService } from '../server/rag/rag-service.js';
import { LocationTools } from '../server/tools/location-tools.js';
import { SessionStore } from '../server/store/session-store.js';

async function startServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-api-'));
  const embedder = createEmbedder(config.embedding);
  const retriever = HybridRetriever.fromFile({ indexFile: config.indexFile, embedder, retrievalConfig: config.retrieval });
  const ragService = new RagService({ retriever, retrievalConfig: config.retrieval });
  const locationTools = LocationTools.fromFile(config.locationsFile);
  const sessionStore = new SessionStore({ dir });
  const app = createApp({ ragService, locationTools, sessionStore });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  return { app, base, close: () => new Promise((resolve) => app.server.close(resolve)) };
}

test('健康检查、配置、统计与静态页面接口', async () => {
  const { base, close } = await startServer();
  try {
    const health = await fetch(`${base}/api/health`).then((r) => r.json());
    assert.equal(health.ok, true);
    const cfg = await fetch(`${base}/api/config`).then((r) => r.json());
    assert.equal(cfg.destination, '黄山风景区');
    const stats = await fetch(`${base}/api/stats`).then((r) => r.json());
    assert.equal(stats.documentCount, 12);
    assert.ok(stats.locations >= 20);
    const html = await fetch(`${base}/`).then((r) => r.text());
    assert.match(html, /黄山云导游/);
    const places = await fetch(`${base}/api/places`).then((r) => r.json());
    assert.ok(places.places.length >= 20);
  } finally {
    await close();
  }
});

test('对话 API：位置缺失追问 → 补充后回答', async () => {
  const { base, close } = await startServer();
  try {
    const post = (body) => fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    }).then((r) => r.json());

    const first = await post({ sessionId: 'api1', message: '我想去排云亭，怎么走？' });
    assert.equal(first.status, 'needs_location');
    assert.deepEqual(first.missing, ['origin']);

    const second = await post({ sessionId: 'api1', message: '我在光明顶' });
    assert.equal(second.status, 'answered');
    assert.match(second.content, /光明顶/);
    assert.match(second.content, /排云亭/);
    assert.match(second.content, /分钟/);

    const session = await fetch(`${base}/api/sessions/api1`).then((r) => r.json());
    assert.equal(session.locationState.origin.name, '光明顶');
    assert.equal(session.locationState.destination.name, '排云亭');
  } finally {
    await close();
  }
});

test('位置同步 API 支持地点选择、坐标匹配与清除', async () => {
  const { base, close } = await startServer();
  try {
    const post = (body) => fetch(`${base}/api/sessions/api2/location`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    }).then((r) => r.json());

    const setOrigin = await post({ originId: 'guangmingding' });
    assert.equal(setOrigin.locationState.origin.name, '光明顶');

    const setGps = await post({ lat: 30.142, lng: 118.160 });
    assert.equal(setGps.locationState.origin.name, '排云亭');

    const setDest = await post({ destinationId: 'yingkesong' });
    assert.equal(setDest.locationState.destination.name, '迎客松');

    const cleared = await post({ clear: true });
    assert.equal(cleared.locationState.origin, null);
    assert.equal(cleared.locationState.destination, null);
  } finally {
    await close();
  }
});

test('地点搜索 API 支持模糊关键词', async () => {
  const { base, close } = await startServer();
  try {
    const guangming = await fetch(`${base}/api/places/search?q=${encodeURIComponent('光明')}&limit=5`).then((r) => r.json());
    assert.equal(guangming.query, '光明');
    assert.equal(guangming.results[0].id, 'guangmingding');
    assert.equal(guangming.results[0].typeLabel, '山峰');

    const north = await fetch(`${base}/api/places/search?q=${encodeURIComponent('北站')}`).then((r) => r.json());
    assert.equal(north.results[0].id, 'huangshan-north-station');

    const empty = await fetch(`${base}/api/places/search?q=${encodeURIComponent('不存在xyz')}`).then((r) => r.json());
    assert.deepEqual(empty.results, []);
  } finally {
    await close();
  }
});

test('位置同步 API 支持手动输入名称，未知地点返回候选', async () => {
  const { base, close } = await startServer();
  try {
    const post = (body) => fetch(`${base}/api/sessions/api-manual/location`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });

    const origin = await post({ originName: '光明' });
    assert.equal(origin.status, 200);
    const originBody = await origin.json();
    assert.equal(originBody.locationState.origin.name, '光明顶');

    const destination = await post({ destinationName: '排云亭' });
    assert.equal(destination.status, 200);
    const destinationBody = await destination.json();
    assert.equal(destinationBody.locationState.destination.name, '排云亭');

    const unknown = await post({ originName: '云海大瀑布' });
    assert.equal(unknown.status, 400);
    const unknownBody = await unknown.json();
    assert.match(unknownBody.error, /云海大瀑布/);
    assert.ok(Array.isArray(unknownBody.suggestions));
  } finally {
    await close();
  }
});

test('位置同步 API 对空字符串与非法 ID 返回 400', async () => {
  const { base, close } = await startServer();
  try {
    const post = (body) => fetch(`${base}/api/sessions/api-invalid/location`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    const empty = await post({ originName: '' });
    assert.equal(empty.status, 400);
    const emptyBody = await empty.json();
    assert.match(emptyBody.error, /未找到/);
    assert.deepEqual(emptyBody.suggestions, []);

    const invalidId = await post({ destinationId: 'not-a-real-place' });
    assert.equal(invalidId.status, 400);
    const invalidBody = await invalidId.json();
    assert.match(invalidBody.error, /地点 ID/);
  } finally {
    await close();
  }
});

test('位置同步 API 分步补齐两个槽位时保留挂起状态', async () => {
  const { base, close } = await startServer();
  try {
    const chat = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 'api-pending', message: '怎么走？' })
    }).then((r) => r.json());
    assert.equal(chat.status, 'needs_location');
    assert.deepEqual([...chat.missing].sort(), ['destination', 'origin']);

    const fillOrigin = await fetch(`${base}/api/sessions/api-pending/location`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ originName: '光明' })
    }).then((r) => r.json());
    assert.equal(fillOrigin.locationState.origin.name, '光明顶');
    assert.deepEqual(fillOrigin.pendingLocation.missing, ['destination']);

    const fillDestination = await fetch(`${base}/api/sessions/api-pending/location`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ destinationName: '排云' })
    }).then((r) => r.json());
    assert.equal(fillDestination.locationState.destination.name, '排云亭');
    assert.equal(fillDestination.pendingLocation, null);
  } finally {
    await close();
  }
});

test('SSE 流式接口返回完整事件序列', async () => {
  const { base, close } = await startServer();
  try {
    const response = await fetch(`${base}/api/chat/stream`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 'api3', message: '从光明顶到排云亭怎么走？' })
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') || '', /text\/event-stream/);
    const text = await response.text();
    const events = [...text.matchAll(/^event: (.+)$/gm)].map((match) => match[1]);
    assert.ok(events.includes('agent_start'));
    assert.ok(events.includes('intent'));
    assert.ok(events.includes('location'));
    assert.ok(events.includes('retrieval'));
    assert.ok(events.filter((event) => event === 'token').length >= 2);
    assert.ok(events.includes('message'));
    assert.ok(events.includes('done'));
    assert.ok(events.indexOf('location') < events.indexOf('retrieval'));
    assert.ok(events.indexOf('retrieval') < events.indexOf('token'));
  } finally {
    await close();
  }
});

test('SSE 位置缺失时返回 location_check 且不返回 retrieval', async () => {
  const { base, close } = await startServer();
  try {
    const response = await fetch(`${base}/api/chat/stream`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 'api4', message: '我想去排云亭，怎么走？' })
    });
    const text = await response.text();
    const events = [...text.matchAll(/^event: (.+)$/gm)].map((match) => match[1]);
    assert.ok(events.includes('location_check'));
    assert.ok(!events.includes('retrieval'));
    assert.ok(events.includes('done'));
  } finally {
    await close();
  }
});

test('非法请求返回 400/404 错误', async () => {
  const { base, close } = await startServer();
  try {
    const badCoords = await fetch(`${base}/api/places/nearest`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ lat: 'abc', lng: 118 })
    });
    assert.equal(badCoords.status, 400);
    const notFound = await fetch(`${base}/api/not-exist`);
    assert.equal(notFound.status, 404);
  } finally {
    await close();
  }
});
