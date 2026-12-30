# 黄山云导游 · AI 旅游讲解 RAG 演示项目

面向黄山风景区的 AI 旅游讲解项目，完整实现 **知识库构建 → 混合检索（BM25 + 向量）→ 位置容错 Agent → LLM 生成 / 本地回退 → SSE 流式前端** 的闭环。项目零外部依赖（仅需 Node.js 22.13+），无需 API Key 即可直接运行，也支持接入任意 OpenAI 兼容大模型。

## 功能亮点

- **黄山专题知识库**：10 篇 Markdown 专题、66 个语义分块，覆盖概况、峰石、奇松云海温泉、路线门票、交通换乘、住宿美食、天气安全、徽州文化、常见问答、四季与多日行程。
- **混合检索 RAG**：中文单字 + 双字分词，BM25 词法得分、256 维本地哈希向量余弦相似度、查询词覆盖率与地点加权融合排序，返回可追溯来源与置信度。
- **位置容错 Agent**：识别路线、附近、位置类意图并抽取地点实体；当缺少当前位置或目的地时**先向用户追问**，拿到补充信息后写入会话位置状态、计算距离/方向/步行估算，再**注入 LLM 提示词**生成讲解。
- **多种位置补充方式**：对话文本（如“我在光明顶”）、侧边栏/弹窗手动输入景点（支持模糊搜索与候选联想）、点击示意地图、经纬度输入、浏览器 GPS 定位；定位失败或权限被拒时自动引导手动输入或选点。
- **可缩放示意地图**：黄山核心景区视图、分级标签与高对比标注；支持按钮/滚轮/双指缩放、拖拽平移、双击放大、适应视图，选中周边景点时自动平移聚焦。
- **双模式 LLM 生成**：支持 OpenAI / DeepSeek / 通义千问 / 本地 vLLM / Ollama 等 OpenAI 兼容接口；未配置或调用失败时自动降级为**本地确定性回退讲解**，保证演示不中断。
- **SSE 流式体验**：`/api/chat/stream` 实时推送意图识别、位置校验、检索来源、Token 片段与完成状态；前端展示 Agent 执行轨迹与引用来源卡片。
- **会话持久化**：会话、画像、位置状态与消息记录保存在 `output/*.json`，支持历史会话切换与新建会话。

## 快速开始

环境要求：Node.js >= 22.13（开发验证版本 Node 26.13，零第三方依赖，无需 `npm install`）。

```powershell
# 1. 进入项目目录
cd huangshan-rag-guide

# 2. 构建/重建检索索引（已内置 data/index.json，可跳过）
npm run build:index

# 3. 启动服务
npm start
```

浏览器打开 <http://127.0.0.1:3000>。默认使用本地回退讲解，无需任何密钥。


### 接入真实大模型

复制 `.env.example` 为 `.env`，按需填写：

```dotenv
LLM_PROVIDER=openai
LLM_API_KEY=sk-xxxx
LLM_BASE_URL=https://api.openai.com/v1
LLM_MODEL=gpt-4o-mini
```

常见兼容配置：

| 服务 | LLM_BASE_URL | LLM_MODEL 示例 |
| --- | --- | --- |
| OpenAI | `https://api.openai.com/v1` | `gpt-4o-mini` |
| DeepSeek | `https://api.deepseek.com/v1` | `deepseek-chat` |
| 通义千问 | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `qwen-plus` |
| 本地 Ollama | `http://127.0.0.1:11434/v1` | `qwen2.5:7b` |

可选配置 `EMBEDDING_API_KEY` 启用远程向量；未配置时使用本地哈希向量。`config.json` 提供默认参数，环境变量优先级更高。

## 使用示例

### 1. 位置缺失 → 追问 → 补充 → 注入 LLM

1. 输入：`我想去排云亭，怎么走？`
2. Agent 识别 `route` 意图与目的地“排云亭”，发现缺少当前位置，返回：
   > 已记录目的地「排云亭」。你现在在黄山的哪个位置？例如光明顶、云谷寺、汤口镇或屯溪老街。
3. 补充：`我在光明顶`
4. Agent 回填位置状态，计算光明顶 → 排云亭约 1340 米直线、约 1810 米山路、约 40 分钟，并把路线与坐标注入 LLM，生成带位置参考的讲解。

也可以在侧边栏直接输入景点名（如“光明”“排云”“北站”，支持模糊匹配与候选联想）后点击“设为当前位置/设为目的地”；或点击示意地图、打开“输入地点”弹窗选点、填写经纬度、使用设备定位。地图可通过左上角 ＋/－/适应按钮、鼠标滚轮、双指捏合缩放，拖拽平移，双击放大。

### 2. 普通讲解

输入：`带老人游黄山，路线怎么安排比较轻松？` 或 `下雨天能去西海大峡谷吗？`

Agent 直接检索黄山知识库，展示命中片段、得分与来源。

### 3. 附近地点

输入：`我在光明顶，附近有什么？`

Agent 基于坐标计算最近地点与方向，并注入讲解。

## 项目结构

```text
huangshan-rag-guide/
├─ config.json                  # 默认配置（端口、LLM、检索参数）
├─ .env.example                 # 环境变量模板
├─ server/
│  ├─ index.js                  # HTTP API + SSE + 静态资源服务
│  ├─ config.js                 # 配置加载与公开配置
│  ├─ utils.js                  # 通用工具
│  ├─ agent/
│  │  ├─ planner.js             # 意图识别、地点实体抽取、用户画像
│  │  ├─ location-resolver.js   # 位置槽位校验与路线/附近上下文解析
│  │  └─ guide-agent.js         # Agent 编排：追问、回填、检索、注入 LLM、SSE
│  ├─ rag/
│  │  ├─ chunker.js             # Markdown 分块
│  │  ├─ tokenizer.js           # 中文单字/双字分词
│  │  ├─ embeddings.js          # 本地哈希向量 / 远程 Embedding
│  │  ├─ index-builder.js       # 索引构建
│  │  ├─ retriever.js           # BM25 + 向量 + 词覆盖 + 位置加权
│  │  └─ rag-service.js         # 检索服务与置信度
│  ├─ llm/
│  │  ├─ client.js              # OpenAI 兼容客户端 + 失败回退
│  │  ├─ prompts.js             # System / User 提示词
│  │  └─ mock-llm.js            # 本地确定性回退讲解器
│  ├─ tools/location-tools.js   # 地点库、别名匹配、Haversine、路线估算
│  └─ store/session-store.js    # 会话持久化
├─ public/                      # 前端单页（原生 ESM，无构建步骤）
│  ├─ index.html
│  ├─ styles.css
│  ├─ app.js
│  └─ assets/logo.svg
├─ data/
│  ├─ knowledge/*.md            # 黄山专题知识库
│  ├─ locations/huangshan.json  # 黄山 9 大片区 + 20 个地点坐标
│  └─ index.json                # 预构建索引
├─ scripts/
│  ├─ build-index.js            # npm run build:index
│  ├─ evaluate.js               # npm run eval 自动评测
│  └─ sync-to-target.ps1        # 同步到 D:\大道朝天\AyanamiRen\huangshan-rag-guide
├─ test/                        # node:test 自动化测试
└─ docs/                        # 架构、API 与演示说明
```

## API 摘要

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 健康检查 |
| GET | `/api/config` | 前端公开配置（LLM 模式、检索参数） |
| GET | `/api/stats` | 知识库、索引、地点统计 |
| GET | `/api/places` | 黄山片区与地点坐标 |
| GET | `/api/places/search?q=&limit=` | 景点名称/别名模糊搜索（支持手动输入联想） |
| POST | `/api/places/nearest` | 根据经纬度查找最近地点 |
| GET | `/api/sessions` | 会话列表 |
| GET | `/api/sessions/:id` | 会话详情 |
| DELETE | `/api/sessions/:id` | 清空会话消息 |
| POST | `/api/sessions/:id/location` | 同步会话位置状态（手动输入/地图/弹窗/GPS；未知地点返回候选） |
| POST | `/api/chat` | 非流式对话 |
| POST | `/api/chat/stream` | SSE 流式对话（agent_start / intent / location_check / location / retrieval / token / message / done） |

详细请求示例见 `docs/API.md`。

## 测试与评测

```powershell
npm test      # 单元测试 + 集成测试（node:test）
npm run eval  # 端到端场景评测，输出 output/eval-report.md
npm run demo  # 命令行多轮演示：位置追问 → 补充 → 注入 LLM
```

评测覆盖：无位置追问、补充后回填并注入 LLM、附近地点、无位置普通问答、设备定位容错、SSE 事件完整性、检索命中与来源可追溯。

当前版本验证结果：`47/47` 项自动化测试通过，`8/8` 个端到端评测场景通过；另外已用本地 OpenAI 兼容模拟端点验证远程 LLM 调用、Prompt 位置注入与失败自动回退。


## 注意事项

- 票价、索道价格、开放轮休、班次时间等均为知识库参考信息，会随季节和政策变化，回答中会提示以“黄山旅游官方平台”和现场公告为准。
- 路线距离/时间为基于直线距离、1.35 山路系数和海拔爬升的**估算值**，不替代景区指示牌和工作人员指引。
- 请勿把真实 API Key 提交到版本库；`.env` 已在 `.gitignore` 中忽略。
