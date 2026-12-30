export function resolveLocationContext({ intent, session, locationTools }) {
  const state = session.locationState || {};
  const origin = state.origin || null;
  const destination = state.destination || null;
  const hasOrigin = Boolean(origin);
  const hasDestination = Boolean(destination);

  if (!intent.needsLocation) {
    return { required: false, missing: [], locationContext: null };
  }

  if (intent.intent === 'route') {
    if (!hasOrigin && !hasDestination) {
      return {
        required: true,
        missing: ['origin', 'destination'],
        question: '为了帮你估算路线和步行时间，需要补充两个位置信息：你现在在黄山的哪个位置？准备去哪个景点？',
        locationContext: null
      };
    }
    if (!hasOrigin) {
      return {
        required: true,
        missing: ['origin'],
        question: `已记录目的地「${destination.name}」。你现在在黄山的哪个位置？例如光明顶、云谷寺、汤口镇或屯溪老街。`,
        locationContext: null
      };
    }
    if (!hasDestination) {
      return {
        required: true,
        missing: ['destination'],
        question: `已记录当前位置「${origin.name}」。你想去黄山的哪个景点或区域？例如排云亭、迎客松、始信峰或西海大峡谷。`,
        locationContext: null
      };
    }
    const route = locationTools.routeEstimate(origin.name, destination.name);
    if (!route.ok) {
      return {
        required: true,
        missing: ['origin', 'destination'],
        question: '这两个地点没有在黄山地点库中找到，请换用更具体的景点名称，例如光明顶、排云亭、玉屏楼、云谷寺或寨西换乘中心。',
        locationContext: null
      };
    }
    return {
      required: false,
      missing: [],
      locationContext: {
        type: 'route',
        origin,
        destination,
        route,
        nearby: []
      }
    };
  }

  if (intent.intent === 'nearby') {
    if (!hasOrigin) {
      return {
        required: true,
        missing: ['origin'],
        question: '为了帮你查找附近景点或设施，需要补充位置信息：你现在在黄山的具体位置是哪里？例如光明顶、排云亭、北海宾馆或汤口镇。',
        locationContext: null
      };
    }
    return {
      required: false,
      missing: [],
      locationContext: {
        type: 'nearby',
        origin,
        destination: null,
        route: null,
        nearby: locationTools.nearest(origin.lat, origin.lng, { limit: 5 })
      }
    };
  }

  if (intent.intent === 'where') {
    if (hasDestination) {
      return {
        required: false,
        missing: [],
        locationContext: { type: 'place', destination, origin: null, route: null, nearby: [] }
      };
    }
    if (hasOrigin) {
      return {
        required: false,
        missing: [],
        locationContext: { type: 'place', destination: origin, origin: null, route: null, nearby: [] }
      };
    }
    return {
      required: true,
      missing: ['destination'],
      question: '你想了解黄山哪个景点的位置？例如光明顶、迎客松、西海大峡谷或云谷索道。',
      locationContext: null
    };
  }

  return { required: false, missing: [], locationContext: null };
}

export function applyEntitiesToLocationState(locationState, entities, locationTools) {
  const next = {
    origin: locationState?.origin || null,
    destination: locationState?.destination || null
  };
  const unresolved = [];
  for (const entity of entities) {
    const place = locationTools.findPlace(entity.name);
    if (!place) {
      unresolved.push(entity.name);
      continue;
    }
    const compact = {
      id: place.id,
      name: place.name,
      kind: place.kind,
      type: place.type,
      lat: place.lat,
      lng: place.lng,
      elevation: place.elevation ?? null,
      description: place.description || ''
    };
    if (entity.role === 'destination') next.destination = compact;
    else next.origin = compact;
  }
  return { next, unresolved };
}
