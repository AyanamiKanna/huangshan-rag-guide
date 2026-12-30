import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadDotEnv(path.join(ROOT_DIR, '.env'));

const fileConfig = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'config.json'), 'utf8'));

function envValue(name) {
  const value = process.env[name];
  return value === undefined || value === '' ? undefined : value;
}

function envNumber(name, fallback) {
  const raw = envValue(name);
  if (raw === undefined) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

const llmApiKey = envValue('LLM_API_KEY') ?? fileConfig.llm.apiKey ?? '';
let llmProvider = envValue('LLM_PROVIDER') ?? fileConfig.llm.provider ?? 'mock';
if (!envValue('LLM_PROVIDER') && llmApiKey && llmProvider === 'mock') {
  llmProvider = 'openai';
}

export const config = {
  appName: fileConfig.appName,
  destination: fileConfig.destination,
  port: envNumber('PORT', fileConfig.port),
  host: envValue('HOST') ?? fileConfig.host,
  llm: {
    provider: llmProvider,
    apiKey: llmApiKey,
    baseUrl: (envValue('LLM_BASE_URL') ?? fileConfig.llm.baseUrl).replace(/\/+$/, ''),
    model: envValue('LLM_MODEL') ?? fileConfig.llm.model,
    timeoutMs: envNumber('LLM_TIMEOUT_MS', fileConfig.llm.timeoutMs),
    temperature: envNumber('LLM_TEMPERATURE', fileConfig.llm.temperature)
  },
  embedding: {
    apiKey: envValue('EMBEDDING_API_KEY') ?? fileConfig.embedding.apiKey ?? '',
    baseUrl: (envValue('EMBEDDING_BASE_URL') ?? fileConfig.embedding.baseUrl).replace(/\/+$/, ''),
    model: envValue('EMBEDDING_MODEL') ?? fileConfig.embedding.model,
    dimensions: fileConfig.embedding.dimensions
  },
  retrieval: {
    topK: envNumber('RETRIEVAL_TOP_K', fileConfig.retrieval.topK),
    minScore: envNumber('RETRIEVAL_MIN_SCORE', fileConfig.retrieval.minScore),
    maxRounds: envNumber('RAG_MAX_ROUNDS', fileConfig.retrieval.maxRounds),
    chunkSize: fileConfig.retrieval.chunkSize,
    chunkOverlap: fileConfig.retrieval.chunkOverlap
  },
  knowledgeDir: path.join(ROOT_DIR, fileConfig.knowledgeDir),
  locationsFile: path.join(ROOT_DIR, fileConfig.locationsFile),
  indexFile: path.join(ROOT_DIR, fileConfig.indexFile),
  outputDir: path.join(ROOT_DIR, 'output'),
  publicDir: path.join(ROOT_DIR, 'public')
};

export function getPublicConfig() {
  const usesRemoteLlm = config.llm.provider !== 'mock' && Boolean(config.llm.apiKey);
  return {
    appName: config.appName,
    destination: config.destination,
    llm: {
      provider: usesRemoteLlm ? config.llm.provider : 'mock',
      model: usesRemoteLlm ? config.llm.model : 'local-grounded-fallback',
      mode: usesRemoteLlm ? 'remote' : 'local',
      label: usesRemoteLlm ? `LLM · ${config.llm.model}` : '本地回退讲解'
    },
    embedding: {
      mode: config.embedding.apiKey ? 'remote' : 'local-hash',
      dimensions: config.embedding.dimensions
    },
    retrieval: {
      topK: config.retrieval.topK,
      minScore: config.retrieval.minScore,
      maxRounds: config.retrieval.maxRounds
    }
  };
}
