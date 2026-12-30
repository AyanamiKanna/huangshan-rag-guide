import { newId, nowIso, toSseEvent, truncate } from '../utils.js';
import { analyzeIntent, detectUserProfile, extractTimeInfo } from './planner.js';
import { resolveLocationContext, applyEntitiesToLocationState } from './location-resolver.js';
import { validateCoordinate } from '../tools/location-tools.js';

function compactPlace(place) {
  if (!place) return null;
  return {
    id: place.id,
    name: place.name,
    kind: place.kind,
    type: place.type,
    lat: place.lat,
    lng: place.lng,
    elevation: place.elevation ?? null,
    description: place.description || ''
  };
}

function uniquePlaces(places) {
  const seen = new Set();
  const result = [];
  for (const place of places) {
    if (!place || seen.has(place.id)) continue;
    seen.add(place.id);
    result.push(place);
  }
  return result;
}

export class GuideAgent {
  constructor({ sessionStore, ragService, llmClient, locationTools, config }) {
    this.sessionStore = sessionStore;
    this.ragService = ragService;
    this.llmClient = llmClient;
    this.locationTools = locationTools;
    this.config = config;
  }

  #resolveTurnLocations({ session, message, intent, pending, clientLocation }) {
    const mentions = this.locationTools.findMentions(message).map((item) => compactPlace(item.place));
    const uniqueMentions = uniquePlaces(mentions);
    const state = {
      origin: session.locationState?.origin || null,
      destination: session.locationState?.destination || null
    };
    const unresolved = [];

    const explicit = intent.explicitEntities || [];
    if (explicit.length) {
      const applied = applyEntitiesToLocationState(state, explicit, this.locationTools);
      Object.assign(state, applied.next);
      unresolved.push(...applied.unresolved);
    }

    if (clientLocation) {
      const coords = validateCoordinate(clientLocation.lat, clientLocation.lng);
      if (coords) {
        const [nearest] = this.locationTools.nearest(coords.lat, coords.lng, { limit: 1 });
        if (nearest && nearest.distanceMeters <= 5000) {
          const place = this.locationTools.byId.get(nearest.id);
          state.origin = {
            ...compactPlace(place),
            source: 'client-gps',
            gpsDistanceMeters: nearest.distanceMeters
          };
        } else {
          state.clientGps = { ...coords, nearest: nearest || null };
        }
      }
    }

    const pendingIntent = pending?.intent;
    const activeIntent = pendingIntent || intent.intent;
    const pendingMissing = new Set(pending?.missing || []);
    const isLocationAnswer = Boolean(pending) && (uniqueMentions.length > 0 || explicit.length > 0 || /^[\s\S]{1,24}$/.test(message.trim()));

    if (activeIntent === 'route') {
      const mentionedIds = new Set(uniqueMentions.map((place) => place.id));
      if (pendingMissing.has('origin') && !pendingMissing.has('destination') && uniqueMentions.length >= 1) {
        const candidate = uniqueMentions.find((place) => place.id !== state.destination?.id) || uniqueMentions[0];
        if (candidate) state.origin = candidate;
      } else if (pendingMissing.has('destination') && !pendingMissing.has('origin') && uniqueMentions.length >= 1) {
        const candidate = uniqueMentions.find((place) => place.id !== state.origin?.id) || uniqueMentions[0];
        if (candidate) state.destination = candidate;
      } else if (pendingMissing.has('origin') && pendingMissing.has('destination') && uniqueMentions.length >= 2) {
        state.origin = uniqueMentions[0];
        state.destination = uniqueMentions[1];
      } else if (!pending && uniqueMentions.length >= 2 && !state.origin) {
        state.origin = uniqueMentions[0];
        state.destination = uniqueMentions[1];
      } else if (uniqueMentions.length === 1) {
        const only = uniqueMentions[0];
        const alreadyAssigned = (state.origin && state.origin.id === only.id) || (state.destination && state.destination.id === only.id);
        if (!alreadyAssigned) {
          if (!state.destination && state.origin && state.origin.id !== only.id) state.destination = only;
          else if (!state.origin && state.destination && state.destination.id !== only.id) state.origin = only;
          else if (!state.origin) state.origin = only;
        }
      }
    } else if (activeIntent === 'nearby') {
      if (uniqueMentions.length >= 1) state.origin = uniqueMentions[0];
    } else if (activeIntent === 'where') {
      if (!state.destination && uniqueMentions.length >= 1) {
        state.destination = uniqueMentions.find((place) => place.id !== state.origin?.id) || uniqueMentions[0];
      } else if (state.destination && !state.origin && uniqueMentions.length >= 2) {
        state.origin = uniqueMentions.find((place) => place.id !== state.destination.id) || null;
      }
    }

    // 若用户直接输入地点名回答待补全问题，而上面未命中，尝试按缺失槽位回填
    if (pending && uniqueMentions.length === 0 && explicit.length === 0) {
      const direct = this.locationTools.findPlace(message);
      if (direct) {
        const place = compactPlace(direct);
        if (activeIntent === 'route') {
          if (pendingMissing.has('origin') && !state.origin) state.origin = place;
          else if (pendingMissing.has('destination') && !state.destination) state.destination = place;
        } else if (activeIntent === 'nearby') {
          state.origin = place;
        } else if (activeIntent === 'where') {
          state.destination = place;
        }
      }
    }

    return { nextState: state, unresolved: [...new Set(unresolved)], activeIntent, isLocationAnswer };
  }

  #buildSearchQuery({ message, pending, locationContext, userProfile, intent }) {
    const parts = [];
    if (pending?.originalQuestion) parts.push(pending.originalQuestion);
    parts.push(message);
    const placeNames = [];
    if (locationContext?.origin) placeNames.push(locationContext.origin.name);
    if (locationContext?.destination) placeNames.push(locationContext.destination.name);
    if (placeNames.length) parts.push(placeNames.join(' '));
    if (intent?.intent === 'route') parts.push('路线 怎么走 步行 时间');
    else if (intent?.intent === 'nearby') parts.push('附近 景点 设施');
    else if (intent?.intent === 'where') parts.push('位置 景点');
    if (userProfile?.party) parts.push(userProfile.party);
    if (userProfile?.weather) parts.push(userProfile.weather);
    return parts.join(' ');
  }

  #candidateReplies(missing) {
    const suggestions = ['光明顶', '排云亭', '玉屏楼', '云谷寺', '北海宾馆', '寨西换乘中心'];
    if (missing.length === 2) return suggestions.slice(0, 4);
    if (missing[0] === 'destination') return ['排云亭', '迎客松', '西海大峡谷', '始兴峰'.replace('兴', '信')];
    return suggestions;
  }

  async run({ sessionId, message, clientLocation = null, onEvent = null }) {
    const emit = (event, data) => {
      if (typeof onEvent === 'function') onEvent(event, data);
    };
    const session = this.sessionStore.getOrCreate(sessionId);
    const userText = String(message || '').trim();
    if (!userText) {
      return { ok: false, error: '消息不能为空' };
    }

    const pendingBefore = session.pendingLocation ? { ...session.pendingLocation } : null;
    this.sessionStore.appendMessage(session, {
      role: 'user',
      content: userText,
      meta: clientLocation ? { clientLocation } : undefined
    });

    const history = session.messages
      .filter((item) => item.role === 'assistant' || item.role === 'user')
      .slice(0, -1)
      .slice(-6)
      .map((item) => ({ role: item.role, content: item.content }));

    session.userProfile = detectUserProfile(userText, session.userProfile || {});
    session.timeInfo = extractTimeInfo(userText, session.timeInfo || {});

    const rawIntent = analyzeIntent(userText);
    const turn = this.#resolveTurnLocations({
      session,
      message: userText,
      intent: rawIntent,
      pending: pendingBefore,
      clientLocation
    });

    const cancelPending = /^(算了|先不问了|不用了|取消|跳过|先这样)/.test(userText);
    let effectiveIntent = rawIntent;
    if (pendingBefore && !cancelPending) {
      const looksLikeAnswer = turn.isLocationAnswer || rawIntent.needsLocation;
      if (looksLikeAnswer) {
        effectiveIntent = {
          ...rawIntent,
          intent: pendingBefore.intent,
          needsLocation: true,
          wantsRoute: pendingBefore.intent === 'route',
          wantsNearby: pendingBefore.intent === 'nearby',
          wantsWhere: pendingBefore.intent === 'where'
        };
      }
    }
    if (cancelPending) {
      session.pendingLocation = null;
      this.sessionStore.save(session);
      const reply = '好的，已取消位置补充。你可以继续问我黄山景点、路线、门票、交通、住宿或文化方面的问题。';
      this.sessionStore.appendMessage(session, { role: 'assistant', content: reply, meta: { intent: 'cancel' } });
      this.sessionStore.save(session);
      emit('agent_start', { sessionId: session.id, intent: 'cancel' });
      emit('token', { delta: reply });
      emit('message', { id: newId('msg'), role: 'assistant', content: reply, meta: { intent: 'cancel' } });
      emit('done', { sessionId: session.id, status: 'answered' });
      return { ok: true, status: 'answered', content: reply };
    }

    // 若用户在待补全状态下切换到完全不相关的新问题，则清除挂起状态
    if (pendingBefore && !turn.isLocationAnswer && rawIntent.intent === 'general' && /[？?]|多少钱|怎么安排|推荐|介绍|历史|文化|天气|美食/.test(userText)) {
      session.pendingLocation = null;
      effectiveIntent = rawIntent;
    }

    const nextState = {
      origin: turn.nextState.origin || null,
      destination: turn.nextState.destination || null
    };
    if (turn.nextState.clientGps) nextState.clientGps = turn.nextState.clientGps;
    session.locationState = nextState;

    emit('agent_start', {
      sessionId: session.id,
      intent: effectiveIntent.intent,
      needsLocation: effectiveIntent.needsLocation
    });
    emit('intent', {
      intent: effectiveIntent.intent,
      entities: effectiveIntent.explicitEntities,
      locationState: { origin: session.locationState.origin, destination: session.locationState.destination }
    });

    const locationCheck = resolveLocationContext({
      intent: effectiveIntent,
      session,
      locationTools: this.locationTools
    });

    if (locationCheck.required) {
      const pending = {
        intent: effectiveIntent.intent,
        missing: locationCheck.missing,
        originalQuestion: pendingBefore?.originalQuestion || userText,
        createdAt: nowIso()
      };
      session.pendingLocation = pending;
      const quickReplies = this.#candidateReplies(locationCheck.missing);
      const unresolvedNote = turn.unresolved.length
        ? `未能在黄山地点库中识别「${turn.unresolved.join('、')}」，请换用更具体的景点名称（如光明顶、排云亭、玉屏楼、云谷寺、寨西换乘中心）。\n\n`
        : '';
      const reply = `${unresolvedNote}${locationCheck.question}\n\n补充位置后，我会结合地点坐标、路线估算和知识库为你讲解。`;
      emit('location_check', {
        required: true,
        missing: locationCheck.missing,
        question: locationCheck.question,
        unresolved: turn.unresolved,
        quickReplies,
        locationState: {
          origin: session.locationState.origin,
          destination: session.locationState.destination
        }
      });
      emit('token', { delta: reply });
      const assistantMessage = {
        id: newId('msg'),
        role: 'assistant',
        content: reply,
        meta: {
          intent: effectiveIntent.intent,
          status: 'needs_location',
          missing: locationCheck.missing,
          unresolved: turn.unresolved,
          quickReplies,
          locationState: session.locationState
        }
      };
      this.sessionStore.appendMessage(session, assistantMessage);
      this.sessionStore.save(session);
      emit('message', assistantMessage);
      emit('done', { sessionId: session.id, status: 'needs_location', missing: locationCheck.missing });
      return {
        ok: true,
        status: 'needs_location',
        question: locationCheck.question,
        missing: locationCheck.missing,
        unresolved: turn.unresolved,
        quickReplies,
        content: reply
      };
    }

    session.pendingLocation = null;

    let locationContext = locationCheck.locationContext;
    if (locationContext && locationContext.destination && locationContext.type === 'place') {
      locationContext = {
        ...locationContext,
        nearby: this.locationTools.nearest(locationContext.destination.lat, locationContext.destination.lng, { limit: 4 })
      };
    }
    if (locationContext && session.locationState.clientGps) {
      locationContext = { ...locationContext, clientGps: session.locationState.clientGps };
    }
    if (locationContext) {
      emit('location', { locationContext });
    } else if (session.locationState.origin || session.locationState.destination) {
      emit('location', {
        locationContext: {
          type: 'context',
          origin: session.locationState.origin,
          destination: session.locationState.destination,
          route: null,
          nearby: []
        }
      });
    }

    const searchQuery = this.#buildSearchQuery({
      message: userText,
      pending: pendingBefore,
      locationContext,
      userProfile: session.userProfile,
      intent: effectiveIntent
    });
    const searchLocations = [locationContext?.origin?.name, locationContext?.destination?.name].filter(Boolean);
    const retrieval = await this.ragService.retrieve(searchQuery, {
      locations: searchLocations,
      topK: this.config.retrieval.topK
    });

    emit('retrieval', {
      query: searchQuery,
      confidence: retrieval.confidence,
      topScore: retrieval.topScore,
      tokens: retrieval.tokens.slice(0, 16),
      sources: retrieval.results.map((item) => ({
        id: item.id,
        docId: item.docId,
        docTitle: item.docTitle,
        category: item.category,
        section: item.section,
        score: item.score,
        bm25: item.bm25,
        vectorScore: item.vectorScore,
        overlap: item.overlap,
        locationBoost: item.locationBoost,
        snippet: truncate(item.text, 150)
      }))
    });

    const effectiveQuestion = pendingBefore?.originalQuestion
      ? `${pendingBefore.originalQuestion}\n（用户补充：${userText}）`
      : userText;
    const profileForLlm = { ...session.userProfile, ...session.timeInfo };
    if (!['route', 'nearby', 'where'].includes(effectiveIntent.intent)) delete profileForLlm.party;
    const contextForLlm = locationContext
      || (['route', 'nearby', 'where'].includes(effectiveIntent.intent)
        && (session.locationState.origin || session.locationState.destination)
        ? { type: 'context', origin: session.locationState.origin, destination: session.locationState.destination }
        : null);
    const generation = await this.llmClient.generate({
      question: effectiveQuestion,
      contextChunks: retrieval.results,
      locationContext: contextForLlm,
      userProfile: profileForLlm,
      intent: effectiveIntent.intent,
      history
    });

    const content = generation.content;
    const tokenChunks = content.match(/[\s\S]{1,36}/g) || [content];
    for (const chunk of tokenChunks) {
      emit('token', { delta: chunk });
    }

    const assistantMessage = {
      id: newId('msg'),
      role: 'assistant',
      content,
      meta: {
        intent: effectiveIntent.intent,
        status: 'answered',
        llm: { source: generation.source, model: generation.model },
        sources: retrieval.results.slice(0, 5).map((item) => ({
          id: item.id,
          docId: item.docId,
          docTitle: item.docTitle,
          category: item.category,
          section: item.section,
          score: item.score,
          snippet: truncate(item.text, 180)
        })),
        locationContext
      }
    };
    this.sessionStore.appendMessage(session, assistantMessage);
    this.sessionStore.save(session);

    emit('message', assistantMessage);
    emit('done', {
      sessionId: session.id,
      status: 'answered',
      llm: { source: generation.source, model: generation.model },
      confidence: retrieval.confidence
    });
    return { ok: true, status: 'answered', content, message: assistantMessage };
  }
}
