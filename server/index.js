import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, getPublicConfig } from './config.js';
import { createEmbedder } from './rag/embeddings.js';
import { HybridRetriever } from './rag/retriever.js';
import { RagService } from './rag/rag-service.js';
import { LocationTools, validateCoordinate } from './tools/location-tools.js';
import { createLlmClient } from './llm/client.js';
import { SessionStore } from './store/session-store.js';
import { GuideAgent } from './agent/guide-agent.js';
import { toSseEvent } from './utils.js';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json'
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store'
  });
  res.end(body);
}

async function readJsonBody(req, limitBytes = 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limitBytes) throw new Error('请求体过大');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  const raw = Buffer.concat(chunks).toString('utf8');
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error('请求体不是合法 JSON');
  }
}

function serveStatic(req, res, publicDir) {
  const url = new URL(req.url, 'http://localhost');
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/') pathname = '/index.html';
  const normalized = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(publicDir, normalized);
  const resolvedPublic = path.resolve(publicDir);
  const resolvedFile = path.resolve(filePath);
  if (!resolvedFile.startsWith(resolvedPublic)) {
    sendJson(res, 403, { error: '禁止访问' });
    return true;
  }
  if (!fs.existsSync(resolvedFile) || !fs.statSync(resolvedFile).isFile()) return false;
  const ext = path.extname(resolvedFile).toLowerCase();
  const body = fs.readFileSync(resolvedFile);
  res.writeHead(200, {
    'content-type': MIME_TYPES[ext] || 'application/octet-stream',
    'content-length': body.length,
    'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=300'
  });
  res.end(body);
  return true;
}

export function createApp(overrides = {}) {
  const appConfig = overrides.config || config;
  const embedder = overrides.embedder || createEmbedder(appConfig.embedding);
  const retriever = overrides.retriever || HybridRetriever.fromFile({
    indexFile: appConfig.indexFile,
    embedder,
    retrievalConfig: appConfig.retrieval
  });
  const ragService = overrides.ragService || new RagService({ retriever, retrievalConfig: appConfig.retrieval });
  const locationTools = overrides.locationTools || LocationTools.fromFile(appConfig.locationsFile);
  const llmClient = overrides.llmClient || createLlmClient(appConfig.llm);
  const sessionStore = overrides.sessionStore || new SessionStore({ dir: appConfig.outputDir });
  const agent = overrides.agent || new GuideAgent({ sessionStore, ragService, llmClient, locationTools, config: appConfig });
  const startedAt = Date.now();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;

    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'access-control-allow-origin': '*',
          'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
          'access-control-allow-headers': 'content-type'
        });
        res.end();
        return;
      }

      if (pathname === '/api/health' && req.method === 'GET') {
        sendJson(res, 200, {
          ok: true,
          appName: appConfig.appName,
          destination: appConfig.destination,
          uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
          llm: llmClient.mode,
          embedder: embedder.mode
        });
        return;
      }

      if (pathname === '/api/config' && req.method === 'GET') {
        sendJson(res, 200, getPublicConfig());
        return;
      }

      if (pathname === '/api/stats' && req.method === 'GET') {
        sendJson(res, 200, {
          ...ragService.stats(),
          locations: locationTools.listPlaces().length,
          llm: {
            mode: llmClient.mode,
            provider: llmClient.provider,
            model: llmClient.model
          },
          retrieval: appConfig.retrieval
        });
        return;
      }

      if (pathname === '/api/places' && req.method === 'GET') {
        sendJson(res, 200, {
          destination: locationTools.data.destination,
          center: locationTools.data.center,
          regions: locationTools.data.regions,
          places: locationTools.data.locations
        });
        return;
      }

      if (pathname === '/api/places/search' && req.method === 'GET') {
        const query = url.searchParams.get('q') || '';
        const limit = Math.min(20, Math.max(1, Number(url.searchParams.get('limit')) || 8));
        const results = locationTools.searchPlaces(query, { limit });
        sendJson(res, 200, { query, results });
        return;
      }

      if (pathname === '/api/places/nearest' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const coords = validateCoordinate(body.lat, body.lng);
        if (!coords) {
          sendJson(res, 400, { error: '经纬度格式不正确' });
          return;
        }
        sendJson(res, 200, {
          ...coords,
          nearest: locationTools.nearest(coords.lat, coords.lng, { limit: body.limit || 5 })
        });
        return;
      }

      if (pathname === '/api/sessions' && req.method === 'GET') {
        sendJson(res, 200, { sessions: sessionStore.list() });
        return;
      }

      const sessionMatch = pathname.match(/^\/api\/sessions\/([a-zA-Z0-9_-]+)$/);
      if (sessionMatch && req.method === 'GET') {
        sendJson(res, 200, sessionStore.getOrCreate(sessionMatch[1]));
        return;
      }
      if (sessionMatch && req.method === 'DELETE') {
        const session = sessionStore.getOrCreate(sessionMatch[1]);
        session.messages = [];
        session.pendingLocation = null;
        session.locationState = { origin: null, destination: null };
        sessionStore.save(session);
        sendJson(res, 200, { ok: true, session });
        return;
      }

      const locationMatch = pathname.match(/^\/api\/sessions\/([a-zA-Z0-9_-]+)\/location$/);
      if (locationMatch && req.method === 'POST') {
        const body = await readJsonBody(req);
        const session = sessionStore.getOrCreate(locationMatch[1]);
        const summarize = (place) => place ? ({
          id: place.id,
          name: place.name,
          kind: place.kind,
          type: place.type,
          lat: place.lat,
          lng: place.lng,
          elevation: place.elevation ?? null,
          description: place.description || ''
        }) : null;
        const hasText = (value) => typeof value === 'string' ? value.trim().length > 0 : value !== undefined && value !== null && String(value).trim().length > 0;
        const resolvePlace = (id, name) => {
          if (hasText(id)) return locationTools.byId.get(id) || null;
          if (hasText(name)) return locationTools.findPlace(name);
          return null;
        };
        const hasOrigin = body.originId !== undefined || body.originName !== undefined;
        const hasDestination = body.destinationId !== undefined || body.destinationName !== undefined;
        const labelFor = (id, name) => (hasText(id) ? `地点 ID「${id}」` : `“${name ?? ''}”`);
        const suggestionsFor = (id, name) => {
          const query = hasText(name) ? name : hasText(id) ? id : '';
          return query
            ? locationTools.searchPlaces(query, { limit: 5 }).map((item) => item.name)
            : [];
        };

        if (body.clear) {
          session.locationState = { origin: null, destination: null };
        } else {
          const coords = validateCoordinate(body.lat, body.lng);
          if (coords) {
            const [nearest] = locationTools.nearest(coords.lat, coords.lng, { limit: 1 });
            if (nearest && nearest.distanceMeters <= 5000) {
              const place = locationTools.byId.get(nearest.id);
              session.locationState.origin = { ...summarize(place), source: 'client-gps', gpsDistanceMeters: nearest.distanceMeters };
            } else {
              session.locationState.clientGps = { ...coords, nearest: nearest || null };
            }
          }
          if (body.clearOrigin) session.locationState.origin = null;
          if (body.clearDestination) session.locationState.destination = null;
          if (hasOrigin) {
            const place = resolvePlace(body.originId, body.originName);
            if (!place) {
              const suggestions = suggestionsFor(body.originId, body.originName);
              const label = labelFor(body.originId, body.originName);
              sendJson(res, 400, {
                error: suggestions.length
                  ? `未找到${label}，你是不是想找：${suggestions.join('、')}`
                  : `未找到${label}，请从黄山地点库中选择或输入具体景点名称`,
                suggestions
              });
              return;
            }
            session.locationState.origin = summarize(place);
          }
          if (hasDestination) {
            const place = resolvePlace(body.destinationId, body.destinationName);
            if (!place) {
              const suggestions = suggestionsFor(body.destinationId, body.destinationName);
              const label = labelFor(body.destinationId, body.destinationName);
              sendJson(res, 400, {
                error: suggestions.length
                  ? `未找到${label}，你是不是想找：${suggestions.join('、')}`
                  : `未找到${label}，请从黄山地点库中选择或输入具体景点名称`,
                suggestions
              });
              return;
            }
            session.locationState.destination = summarize(place);
          }
        }
        if (session.pendingLocation) {
          const pending = { ...session.pendingLocation };
          const missing = pending.missing || [];
          let remaining;
          if (pending.intent === 'nearby') {
            remaining = session.locationState.origin ? [] : ['origin'];
          } else if (pending.intent === 'where') {
            remaining = session.locationState.destination || session.locationState.origin ? [] : ['destination'];
          } else {
            remaining = missing.filter((slot) => !session.locationState[slot]);
          }
          session.pendingLocation = remaining.length ? { ...pending, missing: remaining } : null;
        }
        sessionStore.save(session);
        sendJson(res, 200, {
          ok: true,
          locationState: session.locationState,
          pendingLocation: session.pendingLocation
        });
        return;
      }

      if (pathname === '/api/chat' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const result = await agent.run({
          sessionId: body.sessionId,
          message: body.message,
          clientLocation: body.clientLocation || null
        });
        sendJson(res, result.ok === false ? 400 : 200, result);
        return;
      }

      if (pathname === '/api/chat/stream' && req.method === 'POST') {
        const body = await readJsonBody(req);
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          connection: 'keep-alive',
          'x-accel-buffering': 'no'
        });
        res.write(': connected\n\n');
        const heartbeat = setInterval(() => res.write(': ping\n\n'), 15000);
        try {
          await agent.run({
            sessionId: body.sessionId,
            message: body.message,
            clientLocation: body.clientLocation || null,
            onEvent: (event, data) => {
              res.write(toSseEvent(event, data));
            }
          });
        } catch (error) {
          res.write(toSseEvent('error', { message: error.message }));
        } finally {
          clearInterval(heartbeat);
          res.end();
        }
        return;
      }

      if (req.method === 'GET' && serveStatic(req, res, appConfig.publicDir)) return;

      sendJson(res, 404, { error: '接口或资源不存在' });
    } catch (error) {
      if (!res.headersSent) {
        sendJson(res, 500, { error: error.message || '服务器内部错误' });
      } else {
        res.end();
      }
    }
  });

  return { server, agent, sessionStore, ragService, locationTools, llmClient, config: appConfig };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { server } = createApp();
  server.listen(config.port, config.host, () => {
    console.log(`\n${config.appName} 已启动`);
    console.log(`地址: http://${config.host}:${config.port}`);
    console.log(`LLM 模式: ${config.llm.provider === 'mock' || !config.llm.apiKey ? '本地回退讲解' : config.llm.model}`);
    console.log('按 Ctrl+C 停止服务\n');
  });
}
