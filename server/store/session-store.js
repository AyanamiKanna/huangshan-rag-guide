import fs from 'node:fs';
import path from 'node:path';
import { newId, nowIso, truncate } from '../utils.js';

function sanitizeId(id) {
  return String(id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}

export class SessionStore {
  constructor({ dir }) {
    this.dir = dir;
    this.sessions = new Map();
    fs.mkdirSync(dir, { recursive: true });
  }

  getOrCreate(id) {
    const safeId = sanitizeId(id) || newId('sess');
    if (this.sessions.has(safeId)) return this.sessions.get(safeId);
    const file = path.join(this.dir, `${safeId}.json`);
    if (fs.existsSync(file)) {
      try {
        const session = JSON.parse(fs.readFileSync(file, 'utf8'));
        this.sessions.set(safeId, session);
        return session;
      } catch {
        // 损坏的会话文件直接忽略并重建
      }
    }
    const session = {
      id: safeId,
      title: '新的黄山讲解',
      createdAt: nowIso(),
      updatedAt: nowIso(),
      messages: [],
      userProfile: {},
      timeInfo: {},
      locationState: { origin: null, destination: null },
      pendingLocation: null
    };
    this.sessions.set(safeId, session);
    return session;
  }

  save(session) {
    session.updatedAt = nowIso();
    if (session.messages.length > 200) session.messages = session.messages.slice(-200);
    if (!session.title || session.title === '新的黄山讲解') {
      const firstUser = session.messages.find((item) => item.role === 'user');
      if (firstUser) session.title = truncate(firstUser.content, 26);
    }
    this.sessions.set(session.id, session);
    const file = path.join(this.dir, `${session.id}.json`);
    fs.writeFileSync(file, JSON.stringify(session, null, 2), 'utf8');
    return session;
  }

  appendMessage(session, message) {
    session.messages.push({
      id: newId('msg'),
      createdAt: nowIso(),
      ...message
    });
  }

  list() {
    return [...this.sessions.values()]
      .map((session) => ({
        id: session.id,
        title: session.title,
        updatedAt: session.updatedAt,
        messageCount: session.messages.length
      }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  resetLocation(session) {
    session.locationState = { origin: null, destination: null };
    session.pendingLocation = null;
    return this.save(session);
  }
}
