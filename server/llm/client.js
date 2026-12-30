import { config } from '../config.js';
import { generateLocalReply } from './mock-llm.js';
import { GUIDE_SYSTEM_PROMPT, buildUserPrompt } from './prompts.js';

function shouldUseRemote(llmConfig) {
  return llmConfig.provider !== 'mock' && Boolean(llmConfig.apiKey);
}

async function callChatCompletions({ llmConfig, systemPrompt, userPrompt, signal }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), llmConfig.timeoutMs || 30000);
  const abortHandler = () => controller.abort();
  if (signal) signal.addEventListener('abort', abortHandler, { once: true });
  try {
    const response = await fetch(`${llmConfig.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${llmConfig.apiKey}`
      },
      body: JSON.stringify({
        model: llmConfig.model,
        temperature: llmConfig.temperature ?? 0.35,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      }),
      signal: controller.signal
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`LLM API ${response.status}: ${detail.slice(0, 200)}`);
    }
    const payload = await response.json();
    const content = payload.choices?.[0]?.message?.content;
    if (!content) throw new Error('LLM API 返回内容为空');
    return content;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', abortHandler);
  }
}

export function createLlmClient(llmConfig = config.llm) {
  const remote = shouldUseRemote(llmConfig);
  return {
    mode: remote ? 'remote' : 'local',
    provider: remote ? llmConfig.provider : 'mock',
    model: remote ? llmConfig.model : 'local-grounded-fallback',
    async generate({ question, contextChunks = [], locationContext = null, userProfile = null, history = [], signal, intent = 'general' }) {
      if (remote) {
        try {
          const content = await callChatCompletions({
            llmConfig,
            systemPrompt: GUIDE_SYSTEM_PROMPT,
            userPrompt: buildUserPrompt({ question, contextChunks, locationContext, userProfile, history }),
            signal
          });
          return { content, source: 'remote', model: llmConfig.model };
        } catch (error) {
          const fallback = generateLocalReply({ question, contextChunks, locationContext, userProfile, intent });
          return {
            content: `${fallback}\n\n> 提示：远程 LLM 暂时不可用（${error.message}），已自动切换为本地回退讲解。`,
            source: 'fallback',
            model: 'local-grounded-fallback',
            error: error.message
          };
        }
      }
      return {
        content: generateLocalReply({ question, contextChunks, locationContext, userProfile, intent }),
        source: 'local',
        model: 'local-grounded-fallback'
      };
    }
  };
}
