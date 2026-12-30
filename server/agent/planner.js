const ROUTE_INTENT = /怎么走|怎么去|怎么到|多远|有多远|要多久|需要多久|路线|交通|换乘|坐车|步行|徒步|开车|索道|从.+到|从.+去|想去.+怎么|怎么.+去|(?:怎么|如何|多久|多远|多远啊).*(?:走|去|到|过去|上山|下山)/;
const ITINERARY_INTENT = /(?:路线|行程)(?:怎么|如何)?(?:安排|规划|推荐)|(?:一日游|两日游|三日游|几天|玩几天|怎么玩|怎么安排)/;
const NEARBY_INTENT = /附近|周边|周围|最近的|离我近|离这里近/;
const WHERE_INTENT = /在哪里|在哪儿|位置在哪|怎么去|怎么到|怎么走/;
const LOCATION_HINT_INTENT = /从|我在|我现在在|当前位置|附近|周边|周围|离我|到这|去这|在哪里|在哪儿|位置在哪/;

function cleanEntity(value) {
  return String(value || '')
    .replace(/^(请问|想问|想知道|帮我|麻烦|我们|我|从|到|去|往|在|位于|现在在|想去|要去|准备去|前往)+/, '')
    .replace(/(怎么走|怎么去|怎么到|多远|有多远|需要多久|要多久|附近|周边|周围|路线|交通|位置在哪|在哪里|在哪儿|呢|吗|啊|呀|吧|的)+$/, '')
    .trim();
}

function pushEntity(entities, rawName, role) {
  const name = cleanEntity(rawName);
  if (!name || name.length > 18) return;
  if (/^(这里|那里|这儿|那儿|我|你|他|她|这|那|哪儿|哪里|什么|哪个|怎么|多少)$/.test(name)) return;
  entities.push({ name, role });
}

export function extractLocationEntities(text) {
  const source = String(text || '').trim();
  if (!source) return [];
  const entities = [];

  const fromTo = source.match(/从(.{1,18}?)(?:到|去|往)(.{1,18}?)(?:怎么走|怎么去|怎么到|多远|有多远|要多久|需要多久|路线|交通|[，。！？,.!?]|$)/);
  if (fromTo) {
    pushEntity(entities, fromTo[1], 'origin');
    pushEntity(entities, fromTo[2], 'destination');
  }

  if (!entities.some((item) => item.role === 'origin')) {
    const atOrigin = source.match(/(?:我在|我现在在|现在在|当前位置是|位置是|人在|位于)(.{1,18}?)(?:[，。！？,.!?]|$)/);
    if (atOrigin) pushEntity(entities, atOrigin[1], 'origin');
  }

  if (!entities.some((item) => item.role === 'destination')) {
    const toDestination = source.match(/(?:我想去|我要去|想去|要去|准备去|前往)(.{1,18}?)(?:[，。！？,.!?]|$)/);
    if (toDestination) pushEntity(entities, toDestination[1], 'destination');
  }

  if (!entities.some((item) => item.role === 'origin')) {
    const nearby = source.match(/(.{1,16}?)(?:附近|周边|周围)(?:有|有什么|有哪些|怎么走|景点|吃饭|住宿|酒店|厕所|卫生间|$|[，。！？,.!?])/);
    if (nearby) pushEntity(entities, nearby[1], 'reference');
  }

  if (!entities.some((item) => item.role === 'destination')) {
    const where = source.match(/(.{1,16}?)(?:在哪里|在哪儿|位置在哪)(?:[，。！？,.!?]|$)/);
    if (where) pushEntity(entities, where[1], 'destination');
  }

  if (!entities.some((item) => item.role === 'destination')) {
    const goTo = source.match(/(?:怎么去|怎么到|前往|去)(.{1,16}?)(?:怎么走|多远|有多远|要多久|需要多久|路线|交通|乘索道|坐索道|$|[，。！？,.!?])/);
    if (goTo) pushEntity(entities, goTo[1], 'destination');
  }

  if (!entities.some((item) => item.role === 'destination')) {
    const howTo = source.match(/(.{1,16}?)(?:怎么走|怎么去|怎么到)/);
    if (howTo) pushEntity(entities, howTo[1], 'destination');
  }

  if (!entities.some((item) => item.role === 'origin') && !entities.some((item) => item.role === 'destination')) {
    const bareFromTo = source.match(/(.{1,16}?)到(.{1,16}?)(?:怎么走|怎么去|怎么到|多远|有多远|要多久|需要多久|路线|交通|[，。！？,.!?]|$)/);
    if (bareFromTo) {
      pushEntity(entities, bareFromTo[1], 'origin');
      pushEntity(entities, bareFromTo[2], 'destination');
    }
  }

  return dedupeEntities(entities);
}

function dedupeEntities(entities) {
  const seen = new Set();
  return entities.filter((entity) => {
    const key = `${entity.role}:${entity.name}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function analyzeIntent(question) {
  const text = String(question || '');
  const itinerary = ITINERARY_INTENT.test(text);
  const wantsRoute = ROUTE_INTENT.test(text) && !itinerary;
  const wantsNearby = NEARBY_INTENT.test(text);
  const wantsWhere = WHERE_INTENT.test(text);
  const mentionsLocation = LOCATION_HINT_INTENT.test(text);
  const explicitEntities = extractLocationEntities(text);
  const needsLocation = wantsRoute || wantsNearby || (wantsWhere && mentionsLocation) || explicitEntities.length > 0;

  let intent = 'general';
  if (wantsNearby) intent = 'nearby';
  else if (wantsRoute) intent = 'route';
  else if (wantsWhere && (mentionsLocation || explicitEntities.length > 0)) intent = 'where';

  return {
    intent,
    wantsRoute,
    wantsNearby,
    wantsWhere,
    needsLocation,
    explicitEntities
  };
}

export function detectUserProfile(question, previous = {}) {
  const q = String(question || '');
  const profile = { ...previous };
  if (/老人|长辈|父母|爸妈|爷爷|奶奶|外公|外婆/.test(q)) profile.party = '带老人同行';
  else if (/孩子|儿童|亲子|小孩|宝宝/.test(q)) profile.party = '亲子家庭';
  else if (/摄影|拍照|拍日出|拍晚霞/.test(q)) profile.party = '摄影爱好者';
  else if (/情侣|女朋友|男朋友|爱人|夫妻/.test(q)) profile.party = '情侣/夫妻';
  else if (/一个人|独自|solo/i.test(q)) profile.party = '独自出行';
  else if (/普通游客|大众游客|一般游客/.test(q)) profile.party = '普通游客';
  else if (/朋友|同学|结伴|团队|集体/.test(q)) profile.party = '结伴同行';

  if (/一日游|一天/.test(q)) profile.days = 1;
  else if (/两日游|两天|2天|二日游/.test(q)) profile.days = 2;
  else if (/三日游|三天|3天|三日/.test(q)) profile.days = 3;
  else if (/周末/.test(q) && !profile.days) profile.days = 2;

  if (/第一次|初次/.test(q)) profile.experience = '第一次到黄山';
  if (/体力一般|体力不好|不想太累|轻松/.test(q)) profile.pace = '轻松节奏';
  if (/体力好|徒步|特种兵/.test(q)) profile.pace = '深度徒步';
  if (/预算|便宜|性价比/.test(q)) profile.budget = '注重性价比';
  if (/下雨|雨天|雷雨/.test(q)) profile.weather = '雨天';
  else if (/冬天|冬季|下雪/.test(q)) profile.weather = '冬季';
  else if (/夏天|夏季/.test(q)) profile.weather = '夏季';
  else if (/秋天|秋季/.test(q)) profile.weather = '秋季';
  else if (/春天|春季/.test(q)) profile.weather = '春季';
  else if (/晴天|不下雨|天气怎么样|天气如何/.test(q)) delete profile.weather;
  return profile;
}

export function extractTimeInfo(question, previous = {}) {
  const q = String(question || '');
  const info = { ...previous };
  if (/今天|今日/.test(q)) info.day = '今天';
  else if (/明天|明日/.test(q)) info.day = '明天';
  else if (/后天/.test(q)) info.day = '后天';
  else if (/周末/.test(q)) info.day = '周末';

  const dateMatch = q.match(/(\d{1,2}月\d{1,2}[日号]?)/);
  if (dateMatch) info.date = dateMatch[1];
  const seasonMatch = q.match(/(春季|夏季|秋季|冬季|春天|夏天|秋天|冬天)/);
  if (seasonMatch) info.season = seasonMatch[1];
  return info;
}
