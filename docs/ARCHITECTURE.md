# 系统架构说明

## 1. 总体数据流

```text
用户消息
   │
   ▼
[Agent 编排 GuideAgent]
   ├─ 1. 意图识别 + 实体抽取（planner.js）
   ├─ 2. 位置状态解析（location-resolver.js + location-tools.js）
   │      ├─ 缺少位置 → 挂起 pendingLocation，生成追问，SSE 返回 location_check
   │      └─ 位置齐全 → 计算路线/附近地点，生成 locationContext
   ├─ 3. 混合检索（rag-service.js → retriever.js）
   │      └─ BM25 + 哈希向量 + 词覆盖率 + 位置加权
   ├─ 4. Prompt 组装（prompts.js）
   │      └─ 知识片段 + 位置上下文 + 用户画像 + 最近对话
   └─ 5. LLM 生成（llm/client.js）
          ├─ OpenAI 兼容接口（远程）
          └─ 本地确定性回退讲解（mock-llm.js）
```

## 2. 位置容错机制（核心要求）

### 2.1 何时需要位置

`planner.js` 将问题划分为 `route`（路线/距离/耗时）、`nearby`（附近/周边）、`where`（某景点在哪里）与 `general`。满足以下任一条件时 `needsLocation = true`：

- 包含“怎么走 / 怎么去 / 多远 / 要多久 / 换乘 / 步行”等路线词；
- 包含“附近 / 周边 / 周围 / 最近的”等附近词；
- 询问位置且带有位置指代（从 / 我在 / 附近 / 到这 / 去这）；
- 抽取出明确地点实体。

行程规划类问题（“带老人游黄山路线怎么安排”）由 `ITINERARY_INTENT` 排除，不会误触发位置追问。

### 2.2 槽位与追问策略

位置状态保存在会话中：`locationState = { origin, destination }`。

| 意图 | 缺少 origin | 缺少 destination | 两者都缺 | 齐全 |
| --- | --- | --- | --- | --- |
| route | 追问当前位置，保留已记录目的地 | 追问目的地，保留已记录当前位置 | 一次追问两个位置 | 计算路线 |
| nearby | 追问当前位置 | — | 追问当前位置 | 计算最近地点 |
| where | — | 追问具体景点 | 追问具体景点 | 返回地点详情 + 附近 |

追问消息通过 SSE `location_check` 事件下发，同时写入会话 `pendingLocation`：

```json
{
  "intent": "route",
  "missing": ["origin"],
  "originalQuestion": "我想去排云亭，怎么走？"
}
```

### 2.3 补充信息回填

下一轮用户输入（如“我在光明顶”）会经过：

1. `extractLocationEntities` 抽取“光明顶”；
2. `locationTools.findMentions` 用别名表匹配到地点对象；
3. 根据 `pendingLocation.missing` 回填 `origin`（或 `destination`）；
4. 恢复原问题 `originalQuestion`，重新执行 `resolveLocationContext`；
5. 生成 `locationContext` 并注入 LLM Prompt。

支持的回填渠道：对话文本、侧边栏/弹窗手动输入景点名称（`GET /api/places/search` 联想与模糊匹配，再经 `POST /api/sessions/:id/location` 写入）、地图点击、弹窗选点、经纬度、浏览器 GPS（`POST /api/sessions/:id/location` 或消息携带 `clientLocation`）。

### 2.4 无法解析时的兜底

- 地点不在黄山地点库：Agent 返回 `needs_location` 并提示换用更具体的景点名称（光明顶、排云亭、玉屏楼、云谷寺、寨西换乘中心等）；位置同步接口返回 `400` 与近义候选 `suggestions`，前端保留手动输入框让用户改选，不会写入无效位置。
- GPS 坐标距离黄山超过 5 公里：不强行匹配，保留原始坐标并提示手动选择。
- 用户说“算了 / 取消 / 跳过”：清除挂起状态并正常结束本轮。
- 用户切换到无关新问题：自动清除挂起状态，按普通问答处理。

## 3. 混合检索

### 3.1 分块

`chunker.js` 解析 Markdown frontmatter 与 `##` 二级标题，按小节切块，超长小节按句子切分并保留 40 字重叠。每个分块包含 `docId / docTitle / category / section / tags / locations / text`。

### 3.2 分词与向量

- `tokenizer.js`：中文单字 + 相邻双字，过滤停用词；英文/数字按词切分。
- `embeddings.js`：默认使用 FNV-1a 哈希把中文单字/双字/三字与英文词映射到 256 维向量并归一化；配置 `EMBEDDING_API_KEY` 时切换为远程 Embedding，失败自动降级。

### 3.3 打分公式

```text
score = 0.55 × 归一化BM25 + 0.25 × 向量余弦 + 0.20 × 查询词覆盖率 + 位置加权
```

位置加权：命中会话地点或检索提示地点 +0.14，交通/行程类 +0.03，分类匹配 +0.06。最终按 `minScore` 过滤后取 `topK`。

## 4. LLM 生成与回退

- 远程模式：`POST {LLM_BASE_URL}/chat/completions`，System Prompt 约束“只依据知识片段和位置上下文作答、缺位置先说明、保留估算说明、标注参考知识”。
- 回退模式：`mock-llm.js` 按问题焦点选择核心句、补充句、位置参考、行程/安全提醒和来源，输出结构稳定、可离线演示的讲解。
- 远程调用超时（默认 30s）或报错时自动降级并在回答末尾说明。

## 5. 前端设计

- 原生 ESM 单页应用，无构建步骤。
- 左侧：会话列表、位置槽位、手动输入景点（datalist 联想 + 设为当前位置/目的地）、设备定位、示例问题、LLM 与知识库状态。
- 中间：欢迎页、消息流、位置补充提示条、快捷问题、输入框；消费 SSE 实时渲染。位置补充后自动续答原问题。
- 右侧：黄山景点示意地图（SVG 投影、核心景区默认视野、分级标签与碰撞避让、路线虚线、地点详情）、Agent 执行轨迹、检索来源卡片；屯溪、宏村、西递、黄山北站等外围地点以虚线圆环边缘标记显示。
- 地图交互：左上角 ＋/－/适应按钮、滚轮以指针为锚点缩放、双指 pinch、拖拽平移、双击放大；拖拽在 window 层监听，避免影响景点点击选中；`touch-action: none` 避免触控时页面滚动干扰。
- 移动端：侧边栏抽屉化，地图面板可隐藏/浮层显示。

## 6. 扩展建议

- 将 `data/knowledge` 替换为景区官方资料并补充版本与生效日期字段。
- 将本地哈希向量替换为真实 Embedding + 向量数据库（Milvus / Qdrant / pgvector）。
- 接入实时天气、索道运行状态与客流 API，作为 Agent 工具返回结构化数据。
- 增加多轮行程规划状态机与预算约束求解。
