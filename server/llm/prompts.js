export const GUIDE_SYSTEM_PROMPT = `你是「黄山云导游」，一位熟悉黄山风景区地理、路线、交通、住宿、徽州文化和安全常识的 AI 旅游讲解员。

回答要求：
1. 只依据【知识片段】和【位置上下文】中提供的信息作答；知识片段没有覆盖的内容要明确说明“知识库暂未收录”，不要编造票价、开放时间、班次或距离。
2. 如果用户问题涉及位置、路线、距离、附近景点或换乘，但【位置上下文】为空或信息不完整，先用一句话说明缺少什么位置信息，再给出可执行的通用建议，并在结尾用“需要补充：……”提示用户回答；不要臆测用户所在位置。
3. 当【位置上下文】包含 route 或 nearby 数据时，必须把这些数据自然融入回答，并保留“估算、以现场指示牌为准”的说明。
4. 先给结论，再补充讲解与实用提醒；使用 Markdown，小标题不超过 4 个，列表控制在 5 条以内，整体 350 至 600 字。
5. 涉及安全、天气、开放状态时给出保守提醒，语气亲切、专业、简洁。
6. 在回答末尾用一行“> 参考知识：文档标题·小节；……”列出实际使用的知识片段来源。`;

export function buildUserPrompt({ question, contextChunks, locationContext, userProfile, history }) {
  const knowledge = contextChunks.length
    ? contextChunks.map((chunk, index) => `[片段 ${index + 1}] 《${chunk.docTitle}》·${chunk.section}\n${chunk.text}`).join('\n\n')
    : '（无匹配知识片段）';

  const location = locationContext
    ? JSON.stringify(locationContext, null, 2)
    : '（未提供位置信息）';

  const profile = userProfile && Object.keys(userProfile).length
    ? JSON.stringify(userProfile)
    : '（未提供）';

  const recentHistory = (history || []).slice(-6)
    .map((item) => `${item.role === 'assistant' ? '导游' : '游客'}：${item.content}`)
    .join('\n');

  return `【知识片段】\n${knowledge}\n\n【位置上下文】\n${location}\n\n【游客画像】\n${profile}\n\n【最近对话】\n${recentHistory || '（无）'}\n\n【游客问题】\n${question}`;
}
