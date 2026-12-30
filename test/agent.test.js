import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config } from '../server/config.js';
import { createEmbedder } from '../server/rag/embeddings.js';
import { HybridRetriever } from '../server/rag/retriever.js';
import { RagService } from '../server/rag/rag-service.js';
import { LocationTools } from '../server/tools/location-tools.js';
import { SessionStore } from '../server/store/session-store.js';
import { GuideAgent } from '../server/agent/guide-agent.js';

function createTestAgent(llmOverride = null) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-agent-'));
  const embedder = createEmbedder(config.embedding);
  const retriever = HybridRetriever.fromFile({
    indexFile: config.indexFile,
    embedder,
    retrievalConfig: config.retrieval
  });
  const ragService = new RagService({ retriever, retrievalConfig: config.retrieval });
  const locationTools = LocationTools.fromFile(config.locationsFile);
  const sessionStore = new SessionStore({ dir });
  const calls = [];
  const llmClient = llmOverride || {
    mode: 'test',
    provider: 'test',
    model: 'test-llm',
    async generate(payload) {
      calls.push(payload);
      const route = payload.locationContext?.route;
      const content = route
        ? `已收到位置：${route.origin.name}到${route.destination.name}，约${route.walkingMinutes}分钟。`
        : `已根据${payload.contextChunks.length}个知识片段作答。`;
      return { content, source: 'remote', model: 'test-llm' };
    }
  };
  const agent = new GuideAgent({ sessionStore, ragService, llmClient, locationTools, config });
  return { agent, sessionStore, calls, dir };
}

test('缺少当前位置时先追问，不调用 LLM', async () => {
  const { agent, calls } = createTestAgent();
  const result = await agent.run({ sessionId: 's1', message: '我想去排云亭，怎么走？' });
  assert.equal(result.status, 'needs_location');
  assert.deepEqual(result.missing, ['origin']);
  assert.match(result.question, /排云亭/);
  assert.match(result.question, /哪个位置/);
  assert.equal(calls.length, 0);
});

test('补充“我在光明顶”后回填位置、计算路线并注入 LLM', async () => {
  const { agent, calls, sessionStore } = createTestAgent();
  await agent.run({ sessionId: 's2', message: '我想去排云亭，怎么走？' });
  const result = await agent.run({ sessionId: 's2', message: '我在光明顶' });
  assert.equal(result.status, 'answered');
  assert.equal(calls.length, 1);
  const payload = calls[0];
  assert.equal(payload.locationContext.type, 'route');
  assert.equal(payload.locationContext.origin.name, '光明顶');
  assert.equal(payload.locationContext.destination.name, '排云亭');
  assert.ok(payload.locationContext.route.walkingMinutes > 0);
  assert.match(payload.question, /排云亭/);
  assert.match(payload.question, /我在光明顶/);
  assert.ok(payload.contextChunks.length > 0);
  assert.match(result.content, /光明顶到排云亭/);
  const session = sessionStore.getOrCreate('s2');
  assert.equal(session.pendingLocation, null);
  assert.equal(session.locationState.origin.name, '光明顶');
});

test('同时缺少起点和终点时一次追问两个位置，再分别补充', async () => {
  const { agent, calls } = createTestAgent();
  const first = await agent.run({ sessionId: 's3', message: '怎么走？' });
  assert.equal(first.status, 'needs_location');
  assert.deepEqual(first.missing.sort(), ['destination', 'origin']);
  const second = await agent.run({ sessionId: 's3', message: '我在云谷寺' });
  assert.equal(second.status, 'needs_location');
  assert.deepEqual(second.missing, ['destination']);
  const third = await agent.run({ sessionId: 's3', message: '我想去始信峰' });
  assert.equal(third.status, 'answered');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].locationContext.origin.name, '云谷寺');
  assert.equal(calls[0].locationContext.destination.name, '始信峰');
});

test('附近问题缺少位置时追问，补充后计算最近地点', async () => {
  const { agent, calls } = createTestAgent();
  const first = await agent.run({ sessionId: 's4', message: '附近有什么值得看的？' });
  assert.equal(first.status, 'needs_location');
  assert.deepEqual(first.missing, ['origin']);
  const second = await agent.run({ sessionId: 's4', message: '我在光明顶' });
  assert.equal(second.status, 'answered');
  assert.equal(calls[0].locationContext.type, 'nearby');
  assert.equal(calls[0].locationContext.origin.name, '光明顶');
  assert.ok(calls[0].locationContext.nearby.length >= 3);
});

test('设备定位可自动匹配最近地点并作为位置上下文', async () => {
  const { agent, calls } = createTestAgent();
  const result = await agent.run({
    sessionId: 's5',
    message: '附近有什么？',
    clientLocation: { lat: 30.1328, lng: 118.169 }
  });
  assert.equal(result.status, 'answered');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].locationContext.origin.name, '光明顶');
  assert.equal(calls[0].locationContext.origin.source, 'client-gps');
});

test('GPS 距离黄山过远时不强行匹配，继续追问', async () => {
  const { agent, calls } = createTestAgent();
  const result = await agent.run({
    sessionId: 's6',
    message: '附近有什么？',
    clientLocation: { lat: 31.23, lng: 121.47 }
  });
  assert.equal(result.status, 'needs_location');
  assert.equal(calls.length, 0);
});

test('未知地点给出可操作的兜底提示', async () => {
  const { agent } = createTestAgent();
  const result = await agent.run({ sessionId: 's7', message: '从外星基地到排云亭怎么走？' });
  assert.equal(result.status, 'needs_location');
  assert.ok(result.missing.length >= 1);
  assert.match(result.question, /光明顶|排云亭|玉屏楼|云谷寺/);
});

test('取消位置补充后清除挂起状态并正常回复', async () => {
  const { agent, sessionStore, calls } = createTestAgent();
  await agent.run({ sessionId: 's8', message: '我想去排云亭，怎么走？' });
  const result = await agent.run({ sessionId: 's8', message: '算了' });
  assert.equal(result.status, 'answered');
  assert.equal(calls.length, 0);
  assert.equal(sessionStore.getOrCreate('s8').pendingLocation, null);
});

test('普通知识问答直接检索并调用 LLM', async () => {
  const { agent, calls } = createTestAgent();
  const result = await agent.run({ sessionId: 's9', message: '带老人游黄山路线怎么安排？' });
  assert.equal(result.status, 'answered');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].locationContext, null);
  assert.ok(calls[0].contextChunks.length >= 3);
  assert.match(calls[0].contextChunks.map((item) => item.text).join(' '), /老人|亲子|轻松|索道/);
});

test('SSE 事件顺序完整：位置缺失路径', async () => {
  const { agent } = createTestAgent();
  const events = [];
  await agent.run({ sessionId: 's10', message: '我想去排云亭，怎么走？', onEvent: (event, data) => events.push([event, data]) });
  const names = events.map(([event]) => event);
  assert.ok(names.includes('agent_start'));
  assert.ok(names.includes('intent'));
  assert.ok(names.includes('location_check'));
  assert.ok(names.includes('token'));
  assert.ok(names.includes('message'));
  assert.ok(names.includes('done'));
  const check = events.find(([event]) => event === 'location_check')[1];
  assert.deepEqual(check.missing, ['origin']);
  assert.ok(check.quickReplies.length > 0);
});

test('SSE 事件顺序完整：位置齐全路径', async () => {
  const { agent } = createTestAgent();
  const events = [];
  await agent.run({ sessionId: 's11', message: '从光明顶到排云亭怎么走？', onEvent: (event, data) => events.push([event, data]) });
  const names = events.map(([event]) => event);
  assert.ok(names.indexOf('location') < names.indexOf('retrieval'));
  assert.ok(names.indexOf('retrieval') < names.indexOf('token'));
  assert.ok(names.includes('done'));
  const location = events.find(([event]) => event === 'location')[1];
  assert.equal(location.locationContext.route.destination.name, '排云亭');
});

test('远程 LLM 失败时自动降级为本地回退讲解', async () => {
  const { agent } = createTestAgent();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-agent-fb-'));
  const embedder = createEmbedder(config.embedding);
  const retriever = HybridRetriever.fromFile({ indexFile: config.indexFile, embedder, retrievalConfig: config.retrieval });
  const ragService = new RagService({ retriever, retrievalConfig: config.retrieval });
  const locationTools = LocationTools.fromFile(config.locationsFile);
  const sessionStore = new SessionStore({ dir });
  const failingLlm = {
    mode: 'remote',
    provider: 'openai',
    model: 'gpt-test',
    async generate(payload) {
      const { generateLocalReply } = await import('../server/llm/mock-llm.js');
      return {
        content: `${generateLocalReply(payload)}\n\n> 提示：远程 LLM 暂时不可用（mock failure），已自动切换为本地回退讲解。`,
        source: 'fallback',
        model: 'local-grounded-fallback',
        error: 'mock failure'
      };
    }
  };
  const fallbackAgent = new GuideAgent({ sessionStore, ragService, llmClient: failingLlm, locationTools, config });
  const result = await fallbackAgent.run({ sessionId: 's12', message: '黄山门票多少钱？' });
  assert.equal(result.status, 'answered');
  assert.match(result.content, /本地回退讲解/);
  assert.match(result.content, /参考知识/);
});
