# API 说明

服务默认监听 `http://127.0.0.1:3000`，所有接口返回 JSON（SSE 接口除外）。

## 健康检查

```http
GET /api/health
```

```json
{
  "ok": true,
  "appName": "黄山云导游",
  "destination": "黄山风景区",
  "uptimeSeconds": 12,
  "llm": "local",
  "embedder": "local-hash"
}
```

## 配置与统计

```http
GET /api/config
GET /api/stats
```

`/api/config` 返回前端所需的公开配置（不包含任何密钥）；`/api/stats` 返回文档数、分块数、词表大小、地点数量、当前 LLM 模式与检索参数。

## 地点库

```http
GET /api/places
GET /api/places/search?q=光明&limit=6
POST /api/places/nearest
Content-Type: application/json

{ "lat": 30.1328, "lng": 118.169, "limit": 5 }
```

`/api/places/search` 用于手动输入时的候选联想与模糊匹配，支持景点名、别名、部分关键词（如“光明”“排云”“北站”“老街”），返回 `id / name / type / typeLabel / lat / lng / description / score`，并按名称精确、别名精确、具体地点优先于片区的顺序排序：

## 会话

```http
GET    /api/sessions
GET    /api/sessions/:id
DELETE /api/sessions/:id
```

### 同步位置状态

```http
POST /api/sessions/:id/location
Content-Type: application/json
```

请求体支持以下字段（可组合）：

| 字段 | 说明 |
| --- | --- |
| `originId` / `originName` | 设置当前位置（名称支持模糊匹配，如“光明”“排云”“北站”） |
| `destinationId` / `destinationName` | 设置目的地（名称支持模糊匹配） |
| `lat` / `lng` | 使用经纬度匹配最近地点（5 公里内） |
| `clearOrigin` / `clearDestination` | 清除单个槽位 |
| `clear: true` | 清除全部位置状态 |

响应：

```json
{
  "ok": true,
  "locationState": {
    "origin": { "id": "guangmingding", "name": "光明顶", "lat": 30.1328, "lng": 118.169 },
    "destination": null
  },
  "pendingLocation": null
}
```

名称无法匹配时返回 `400`，并附带可供用户点选的候选：

```json
{
  "error": "未找到“云海大瀑布”，请从黄山地点库中选择或输入具体景点名称",
  "suggestions": ["光明顶", "排云亭", "迎客松"]
}
```

## 对话（非流式）

```http
POST /api/chat
Content-Type: application/json

{
  "sessionId": "demo",
  "message": "我想去排云亭，怎么走？",
  "clientLocation": { "lat": 30.1328, "lng": 118.169 }
}
```

`clientLocation` 可选。缺少位置时返回：

```json
{
  "ok": true,
  "status": "needs_location",
  "missing": ["origin"],
  "question": "已记录目的地「排云亭」。你现在在黄山的哪个位置？例如光明顶、云谷寺、汤口镇或屯溪老街。",
  "quickReplies": ["光明顶", "排云亭", "玉屏楼", "云谷寺"],
  "content": "..."
}
```

补充“我在光明顶”后返回 `status: "answered"`，`message.meta.locationContext.route` 包含路线估算，`message.meta.sources` 包含引用片段。

## 对话（SSE 流式）

```http
POST /api/chat/stream
Content-Type: application/json
Accept: text/event-stream

{ "sessionId": "demo", "message": "从光明顶到排云亭怎么走？" }
```

事件顺序：

| 事件 | 说明 |
| --- | --- |
| `agent_start` | 本轮开始，包含意图与是否需要位置 |
| `intent` | 意图、实体、当前位置状态 |
| `location_check` | 位置缺失，返回 `missing / question / quickReplies`，本轮结束 |
| `location` | 位置上下文（route / nearby / place / context） |
| `retrieval` | 检索查询、置信度、命中片段与各项得分 |
| `token` | 回答文本片段 |
| `message` | 完整助手消息（含 meta） |
| `done` | 本轮完成状态、LLM 来源、置信度 |
| `error` | 异常信息 |

示例帧：

```text
event: location
data: {"locationContext":{"type":"route","origin":{"name":"光明顶"},"destination":{"name":"排云亭"},"route":{"straightMeters":1340,"walkingMeters":1810,"walkingMinutes":40,"direction":"西北"}}}
```
