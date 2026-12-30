import fs from 'node:fs';
import { clamp, round } from '../utils.js';

const DIRECTIONS = ['正北', '东北', '正东', '东南', '正南', '西南', '正西', '西北'];

function normalizeName(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[\s·•,，。!！?？:：'"“”‘’()（）\[\]【】<>《》\/\\-]+/g, '');
}

function compactName(value) {
  return [...normalizeName(value)].filter((char) => /[\u4e00-\u9fff0-9a-z]/.test(char)).join('');
}

function haversineMeters(lat1, lng1, lat2, lng2) {
  const radius = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * radius * Math.asin(Math.sqrt(a));
}

function bearingDegrees(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const deltaLng = toRad(lng2 - lng1);
  const y = Math.sin(deltaLng) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(deltaLng);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

function directionName(degrees) {
  return DIRECTIONS[Math.round(degrees / 45) % 8];
}

export class LocationTools {
  constructor(locationData) {
    this.data = locationData;
    this.places = this.#flattenPlaces();
    this.byId = new Map(this.places.map((place) => [place.id, place]));
  }

  static fromFile(filePath) {
    return new LocationTools(JSON.parse(fs.readFileSync(filePath, 'utf8')));
  }

  #flattenPlaces() {
    const regions = (this.data.regions || []).map((region) => ({
      ...region,
      kind: 'region',
      aliases: region.aliases || []
    }));
    const locations = (this.data.locations || []).map((location) => ({
      ...location,
      kind: 'location',
      aliases: location.aliases || []
    }));
    return [...regions, ...locations];
  }

  listPlaces() {
    return this.places.map((place) => ({
      id: place.id,
      name: place.name,
      kind: place.kind,
      type: place.type,
      regionId: place.regionId || place.id,
      elevation: place.elevation ?? null,
      description: place.description || ''
    }));
  }

  findPlace(text) {
    const rawSource = compactName(text);
    const source = compactName(String(text || '')
      .replace(/(请问|我想去|我要去|我在|位于|当前位置是|目的地是|去|到|往|在)/g, '')) || rawSource;
    if (!source) return null;
    const exactMatches = [];
    for (const place of this.places) {
      const nameKey = compactName(place.name);
      const aliasKeys = (place.aliases || []).map(compactName).filter(Boolean);
      if (nameKey === source || aliasKeys.includes(source)) {
        exactMatches.push({
          place,
          nameExact: nameKey === source,
          aliasExact: aliasKeys.includes(source),
          isLocation: place.kind === 'location'
        });
      }
    }
    if (exactMatches.length) {
      exactMatches.sort((a, b) => {
        if (a.nameExact !== b.nameExact) return a.nameExact ? -1 : 1;
        if (a.isLocation !== b.isLocation) return a.isLocation ? -1 : 1;
        return 0;
      });
      return exactMatches[0].place;
    }

    const matches = [];
    for (const place of this.places) {
      const candidates = [place.name, ...(place.aliases || [])]
        .map((item) => compactName(item))
        .filter(Boolean);
      const nameKey = compactName(place.name);
      const aliasKeys = (place.aliases || []).map(compactName).filter(Boolean);
      for (const candidate of candidates) {
        if (!source.includes(candidate)) continue;
        const exact = source === candidate;
        const nameExact = nameKey === source;
        const aliasExact = aliasKeys.includes(source);
        matches.push({
          place,
          matched: candidate,
          exact,
          nameExact,
          aliasExact,
          isLocation: place.kind === 'location',
          length: candidate.length
        });
      }
    }
    if (matches.length) {
      matches.sort((a, b) => {
        if (a.isLocation !== b.isLocation) return a.isLocation ? -1 : 1;
        if (a.aliasExact !== b.aliasExact) return a.aliasExact ? -1 : 1;
        if (a.nameExact !== b.nameExact) return a.nameExact ? -1 : 1;
        if (a.exact !== b.exact) return a.exact ? -1 : 1;
        return b.length - a.length;
      });
      return matches[0].place;
    }

    // 容错：允许只输入部分关键词，优先返回具体地点
    const characters = [...source].filter((char) => /[\u4e00-\u9fff]/.test(char));
    if (characters.length < 2) return null;
    const scored = this.places.map((place) => {
      const names = [place.name, ...(place.aliases || [])].map(compactName);
      const hit = names.reduce((best, name) => {
        let count = 0;
        for (const char of characters) if (name.includes(char)) count += 1;
        const ratio = count / Math.max(characters.length, 1);
        return Math.max(best, ratio);
      }, 0);
      return { place, hit, isLocation: place.kind === 'location' };
    }).filter((item) => item.hit >= 0.6).sort((a, b) => {
      if (a.isLocation !== b.isLocation) return a.isLocation ? -1 : 1;
      return b.hit - a.hit;
    });
    return scored[0]?.place || null;
  }

  searchPlaces(query, options = {}) {
    const limit = Math.max(1, Math.min(50, Number(options.limit) || 8));
    const source = compactName(query);
    const typeLabels = {
      peak: '山峰', station: '索道/站点', transport: '交通枢纽', hotel: '住宿',
      valley: '峡谷', hub: '补给枢纽', attraction: '景点', landmark: '地标', gateway: '门户', zone: '片区', city: '城区'
    };
    if (!source) {
      return this.places
        .filter((place) => place.kind === 'location')
        .slice(0, limit)
        .map((place) => this.#toSearchItem(place, 0, typeLabels));
    }

    const exactMatches = [];
    const partialMatches = [];
    for (const place of this.places) {
      const candidates = [place.name, ...(place.aliases || [])].map(compactName).filter(Boolean);
      let best = 0;
      let matchedBy = '';
      let matchedByName = false;
      for (const [candidateIndex, candidate] of candidates.entries()) {
        if (candidate === source) {
          best = 1;
          matchedBy = candidate;
          matchedByName = candidateIndex === 0;
          break;
        }
        if (candidate.includes(source) || source.includes(candidate)) {
          const ratio = Math.min(candidate.length, source.length) / Math.max(candidate.length, source.length);
          const score = 0.55 + ratio * 0.35;
          if (score > best) { best = score; matchedBy = candidate; matchedByName = candidateIndex === 0; }
          continue;
        }
        const shared = [...source].filter((char) => candidate.includes(char)).length;
        const fuzzy = shared / Math.max(source.length, candidate.length, 1);
        if (fuzzy >= 0.5) {
          const score = 0.35 + fuzzy * 0.35;
          if (score > best) { best = score; matchedBy = candidate; matchedByName = candidateIndex === 0; }
        }
      }
      if (best >= 1) exactMatches.push({ place, score: best, matchedBy, matchedByName });
      else if (best > 0) partialMatches.push({ place, score: best, matchedBy, matchedByName });
    }
    const nameExact = (place) => compactName(place.name) === source;
    const aliasExact = (place) => (place.aliases || []).some((alias) => compactName(alias) === source);
    const ranked = [...exactMatches, ...partialMatches]
      .sort((a, b) => {
        if (nameExact(a.place) !== nameExact(b.place)) return nameExact(a.place) ? -1 : 1;
        if (aliasExact(a.place) !== aliasExact(b.place)) return aliasExact(a.place) ? -1 : 1;
        if (a.place.kind !== b.place.kind) return a.place.kind === 'location' ? -1 : 1;
        if (a.matchedByName !== b.matchedByName) return a.matchedByName ? -1 : 1;
        if (a.score !== b.score) return b.score - a.score;
        return (b.matchedBy?.length || 0) - (a.matchedBy?.length || 0);
      })
      .slice(0, limit);
    return ranked.map((item) => this.#toSearchItem(item.place, item.score, typeLabels, item.matchedBy));
  }

  #toSearchItem(place, score, typeLabels, matchedBy = '') {
    return {
      id: place.id,
      name: place.name,
      kind: place.kind,
      type: place.type,
      typeLabel: typeLabels[place.type] || '地点',
      regionId: place.regionId || place.id,
      lat: place.lat,
      lng: place.lng,
      elevation: place.elevation ?? null,
      description: place.description || '',
      score: round(score, 3),
      matchedBy
    };
  }

  findMentions(text) {
    const source = String(text || '').toLowerCase().replace(/\s+/g, '');
    const mentions = [];
    for (const place of this.places) {
      const candidates = [place.name, ...(place.aliases || [])]
        .map((item) => String(item).toLowerCase().replace(/\s+/g, ''))
        .filter(Boolean)
        .sort((a, b) => b.length - a.length);
      for (const candidate of candidates) {
        const index = source.indexOf(candidate);
        if (index !== -1) {
          const exactBoundary = index === 0 || index + candidate.length === source.length;
          mentions.push({ place, candidate, index, length: candidate.length, isLocation: place.kind === 'location', exactBoundary });
          break;
        }
      }
    }
    mentions.sort((a, b) => {
      if (a.index !== b.index) return a.index - b.index;
      if (a.isLocation !== b.isLocation) return a.isLocation ? -1 : 1;
      if (a.exactBoundary !== b.exactBoundary) return a.exactBoundary ? -1 : 1;
      return b.length - a.length;
    });
    const deduped = [];
    for (const mention of mentions) {
      const overlaps = deduped.some((existing) => mention.index < existing.index + existing.length
        && mention.index + mention.length > existing.index);
      if (!overlaps) deduped.push(mention);
    }
    return deduped;
  }

  nearest(lat, lng, options = {}) {
    const limit = options.limit ?? 3;
    const kind = options.kind;
    const candidates = this.places.filter((place) => !kind || place.kind === kind);
    return candidates
      .map((place) => {
        const distance = haversineMeters(lat, lng, place.lat, place.lng);
        const bearing = bearingDegrees(lat, lng, place.lat, place.lng);
        return {
          id: place.id,
          name: place.name,
          kind: place.kind,
          type: place.type,
          distanceMeters: Math.round(distance),
          direction: directionName(bearing),
          bearing: round(bearing, 1)
        };
      })
      .sort((a, b) => a.distanceMeters - b.distanceMeters)
      .slice(0, limit);
  }

  routeEstimate(originName, destinationName) {
    const origin = this.findPlace(originName);
    const destination = this.findPlace(destinationName);
    if (!origin || !destination) {
      return {
        ok: false,
        missing: [!origin ? originName : null, !destination ? destinationName : null].filter(Boolean)
      };
    }
    const straightMeters = haversineMeters(origin.lat, origin.lng, destination.lat, destination.lng);
    const walkingMeters = Math.round(straightMeters * 1.35 / 10) * 10;
    const elevationDelta = (destination.elevation ?? 0) - (origin.elevation ?? 0);
    const ascentPenalty = Math.max(0, elevationDelta) / 12;
    const descentPenalty = Math.max(0, -elevationDelta) / 35;
    const walkingMinutes = Math.max(5, Math.round((walkingMeters / 55 + ascentPenalty + descentPenalty) / 5) * 5);
    return {
      ok: true,
      origin: { id: origin.id, name: origin.name, lat: origin.lat, lng: origin.lng, elevation: origin.elevation ?? null },
      destination: { id: destination.id, name: destination.name, lat: destination.lat, lng: destination.lng, elevation: destination.elevation ?? null },
      straightMeters: Math.round(straightMeters),
      walkingMeters,
      elevationDelta: Math.round(elevationDelta),
      walkingMinutes,
      direction: directionName(bearingDegrees(origin.lat, origin.lng, destination.lat, destination.lng)),
      note: '估算基于直线距离、1.35 山路系数和海拔爬升惩罚，未计入排队、休息和具体步道绕行，实际以景区指示牌和工作人员指引为准。'
    };
  }
}

export function validateCoordinate(lat, lng) {
  const latNum = Number(lat);
  const lngNum = Number(lng);
  if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) return null;
  if (latNum < -90 || latNum > 90 || lngNum < -180 || lngNum > 180) return null;
  return { lat: latNum, lng: lngNum };
}
