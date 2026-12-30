import { config } from '../server/config.js';
import { createEmbedder } from '../server/rag/embeddings.js';
import { HybridRetriever } from '../server/rag/retriever.js';
import { RagService } from '../server/rag/rag-service.js';
import { LocationTools } from '../server/tools/location-tools.js';
import { createLlmClient } from '../server/llm/client.js';
import { SessionStore } from '../server/store/session-store.js';
import { GuideAgent } from '../server/agent/guide-agent.js';

const embedder = createEmbedder(config.embedding);
const retriever = HybridRetriever.fromFile({ indexFile: config.indexFile, embedder, retrievalConfig: config.retrieval });
const ragService = new RagService({ retriever, retrievalConfig: config.retrieval });
const locationTools = LocationTools.fromFile(config.locationsFile);
const llmClient = createLlmClient(config.llm);
const sessionStore = new SessionStore({ dir: config.outputDir });
const agent = new GuideAgent({ sessionStore, ragService, llmClient, locationTools, config });

const sessionId = `demo_${Date.now().toString(36)}`;
const turns = [
  '我想去排云亭，怎么走？',
  '我在光明顶',
  '带老人游黄山，路线怎么安排比较轻松？',
  '下雨天能去西海大峡谷吗？'
];

console.log(`黄山云导游 CLI 演示（会话 ${sessionId}，LLM=${llmClient.mode}）\n`);
for (const message of turns) {
  console.log(`游客：${message}`);
  const result = await agent.run({ sessionId, message });
  if (result.status === 'needs_location') {
    console.log(`导游（位置追问）：${result.content}\n`);
  } else {
    console.log(`导游（${result.message?.meta?.llm?.source || 'local'}）：\n${result.content}\n`);
  }
  console.log('─'.repeat(64));
}
