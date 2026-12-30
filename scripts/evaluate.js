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

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-eval-'));
const embedder = createEmbedder(config.embedding);
const retriever = HybridRetriever.fromFile({ indexFile: config.indexFile, embedder, retrievalConfig: config.retrieval });
const ragService = new RagService({ retriever, retrievalConfig: config.retrieval });
const locationTools = LocationTools.fromFile(config.locationsFile);
const sessionStore = new SessionStore({ dir: tmpDir });
const llmCalls = [];
const spyLlm = {
  mode: 'spy',
  provider: 'spy',
  model: 'spy-llm',
  async generate(payload) {
    llmCalls.push(payload);
    const route = payload.locationContext?.route;
    const content = route
      ? `已注入位置：${route.origin.name} → ${route.destination.name}，估算 ${route.walkingMinutes} 分钟。`
      : `已注入 ${payload.contextChunks.length} 个知识片段。`;
    return { content, source: 'remote', model: 'spy-llm' };
  }
};
const agent = new GuideAgent({ sessionStore, ragService, llmClient: spyLlm, locationTools, config });

const results = [];
async function runScenario(name, fn) {
  const beforeCalls = llmCalls.length;
  try {
    const detail = await fn();
    results.push({ name, pass: true, detail, llmCalls: llmCalls.length - beforeCalls });
  } catch (error) {
    results.push({ name, pass: false, detail: error.message, llmCalls: llmCalls.length - beforeCalls });
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

await runScenario('位置缺失时追问，不调用 LLM', async () => {
  const r = await agent.run({ sessionId: 'e1', message: '我想去排云亭，怎么走？' });
  assert(r.status === 'needs_location', `期望 needs_location，实际 ${r.status}`);
  assert(r.missing.includes('origin'), '应缺少 origin');
  assert(r.question.includes('排云亭'), '追问应保留目的地');
  assert(llmCalls.length === 0, '追问轮不应调用 LLM');
  return `状态=${r.status}，缺失=${r.missing.join(',')}`;
});

await runScenario('补充位置后回填并注入 LLM', async () => {
  const r = await agent.run({ sessionId: 'e1', message: '我在光明顶' });
  assert(r.status === 'answered', `期望 answered，实际 ${r.status}`);
  assert(llmCalls.length === 1, '应调用 LLM 一次');
  const payload = llmCalls[0];
  assert(payload.locationContext?.type === 'route', '应生成 route 位置上下文');
  assert(payload.locationContext.route.origin.name === '光明顶', '起点应为光明顶');
  assert(payload.locationContext.route.destination.name === '排云亭', '终点应为排云亭');
  assert(payload.locationContext.route.walkingMinutes > 0, '应估算步行时间');
  assert(payload.contextChunks.length > 0, '应注入检索片段');
  assert(payload.question.includes('我想去排云亭'), '应恢复原问题');
  return `路线=${payload.locationContext.route.origin.name}→${payload.locationContext.route.destination.name}，约${payload.locationContext.route.walkingMinutes}分钟，片段=${payload.contextChunks.length}`;
});

await runScenario('同时缺少起点终点时连续追问', async () => {
  const first = await agent.run({ sessionId: 'e2', message: '怎么走？' });
  assert(first.status === 'needs_location' && first.missing.length === 2, '首次应追问两个位置');
  const second = await agent.run({ sessionId: 'e2', message: '我在云谷寺' });
  assert(second.status === 'needs_location' && second.missing[0] === 'destination', '第二次应追问目的地');
  const before = llmCalls.length;
  const third = await agent.run({ sessionId: 'e2', message: '我想去始信峰' });
  assert(third.status === 'answered', '第三次应回答');
  assert(llmCalls.length === before + 1, '第三次应调用 LLM');
  return `追问序列：2 个缺失 → destination → answered`;
});

await runScenario('附近问题缺少位置时追问并计算最近地点', async () => {
  const first = await agent.run({ sessionId: 'e3', message: '附近有什么值得看的？' });
  assert(first.status === 'needs_location', '缺少位置应追问');
  const second = await agent.run({ sessionId: 'e3', message: '我在光明顶' });
  assert(second.status === 'answered', '补充后应回答');
  const payload = llmCalls.at(-1);
  assert(payload.locationContext?.type === 'nearby', '应生成 nearby 上下文');
  assert(payload.locationContext.nearby[0].name === '光明顶' || payload.locationContext.nearby[0].distanceMeters < 500, '最近地点应合理');
  return `附近地点=${payload.locationContext.nearby.slice(0, 3).map((item) => `${item.name}(${item.distanceMeters}m)`).join('、')}`;
});

await runScenario('设备 GPS 自动匹配最近地点', async () => {
  const before = llmCalls.length;
  const r = await agent.run({ sessionId: 'e4', message: '附近有什么？', clientLocation: { lat: 30.1328, lng: 118.169 } });
  assert(r.status === 'answered', 'GPS 命中应直接回答');
  assert(llmCalls.length === before + 1, '应调用 LLM');
  const payload = llmCalls.at(-1);
  assert(payload.locationContext.origin.name === '光明顶', 'GPS 应匹配光明顶');
  return `GPS → ${payload.locationContext.origin.name}`;
});

await runScenario('GPS 远离黄山时容错追问', async () => {
  const before = llmCalls.length;
  const r = await agent.run({ sessionId: 'e5', message: '附近有什么？', clientLocation: { lat: 31.23, lng: 121.47 } });
  assert(r.status === 'needs_location', '远离黄山不应强行匹配');
  assert(llmCalls.length === before, '不应调用 LLM');
  return '状态=needs_location，已引导手动补充';
});

await runScenario('普通知识问答直接检索回答', async () => {
  const before = llmCalls.length;
  const r = await agent.run({ sessionId: 'e6', message: '带老人游黄山路线怎么安排？' });
  assert(r.status === 'answered', '应直接回答');
  assert(llmCalls.length === before + 1, '应调用 LLM');
  const payload = llmCalls.at(-1);
  assert(payload.locationContext === null, '普通问答不应要求位置');
  assert(payload.contextChunks.length >= 3, '应注入多个知识片段');
  return `片段=${payload.contextChunks.length}，Top1=${payload.contextChunks[0].docTitle}·${payload.contextChunks[0].section}`;
});

await runScenario('SSE 事件完整且顺序正确', async () => {
  const events = [];
  await agent.run({ sessionId: 'e7', message: '从光明顶到排云亭怎么走？', onEvent: (event) => events.push(event) });
  const required = ['agent_start', 'intent', 'location', 'retrieval', 'token', 'message', 'done'];
  for (const name of required) assert(events.includes(name), `缺少事件 ${name}`);
  assert(events.indexOf('location') < events.indexOf('retrieval'), 'location 应早于 retrieval');
  assert(events.indexOf('retrieval') < events.indexOf('token'), 'retrieval 应早于 token');
  return `事件数=${events.length}：${required.join(' → ')}`;
});

const passed = results.filter((item) => item.pass).length;
const reportLines = [
  '# 黄山云导游 RAG 端到端评测报告',
  '',
  `- 生成时间：${new Date().toISOString()}`,
  `- 通过：${passed}/${results.length}`,
  `- 知识库：${retriever.stats().documentCount} 篇 / ${retriever.stats().chunkCount} 分块 / ${retriever.stats().vocabularySize} 词`,
  `- Embedding：${embedder.mode} (${embedder.dimensions} 维)`,
  `- LLM 评测桩：spy-llm（记录注入 Prompt 上下文）`,
  '',
  '| 场景 | 结果 | LLM 调用 | 详情 |',
  '| --- | --- | --- | --- |'
];
for (const item of results) {
  reportLines.push(`| ${item.name} | ${item.pass ? '✅ 通过' : '❌ 失败'} | ${item.llmCalls} | ${String(item.detail).replace(/\|/g, '\\|')} |`);
}
const report = `${reportLines.join('\n')}\n`;
fs.mkdirSync(config.outputDir, { recursive: true });
const reportPath = path.join(config.outputDir, 'eval-report.md');
fs.writeFileSync(reportPath, report, 'utf8');
console.log(report);
console.log(`评测报告已写入: ${reportPath}`);
process.exit(passed === results.length ? 0 : 1);
