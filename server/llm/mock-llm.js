import { splitSentences } from '../utils.js';

function detectFocus(question) {
  const q = String(question || '');
  if (/门票|预约|多少钱|票价|优惠|二次进山/.test(q)) return 'ticket';
  if (/路线|行程|怎么安排|一日游|两日游|三日游|几天/.test(q)) return 'route';
  if (/交通|高铁|怎么去|北站|换乘|自驾|停车|机场/.test(q)) return 'transport';
  if (/住|酒店|宾馆|住宿|床位/.test(q)) return 'stay';
  if (/吃|美食|徽菜|餐|补给|烧饼/.test(q)) return 'food';
  if (/天气|下雨|雷雨|冬天|冬季|穿什么|装备|冷/.test(q)) return 'weather';
  if (/安全|猴子|无人机|迷路|受伤|防火/.test(q)) return 'safety';
  if (/历史|文化|徐霞客|徽州|画派|李白|古诗/.test(q)) return 'culture';
  if (/松|云海|日出|日落|温泉|瀑布|迎客松/.test(q)) return 'scenery';
  if (/光明顶|莲花峰|天都峰|飞来石|猴子观海|梦笔生花|始信峰|鳌鱼峰|百步云梯/.test(q)) return 'peak';
  return 'general';
}

function pickLead(snippets, focus) {
  const joined = snippets.join(' ');
  const sentences = splitSentences(joined).filter((sentence) => sentence.length >= 12);
  const patterns = {
    ticket: /门票|预约|旺季|淡季|二次进山|索道/,
    route: /路线|推荐|索道|步行|小时|行程|一日游|两日游/,
    transport: /高铁|北站|换乘|车程|班车|汤口|自驾/,
    stay: /住宿|宾馆|酒店|床位|北海|西海|天海|汤口/,
    food: /徽菜|臭鳜鱼|毛豆腐|烧饼|补给|餐饮/,
    weather: /气温|温差|雨|雪|雷雨|装备|防滑|季节/,
    safety: /安全|护栏|雷雨|猴子|无人机|防火|求助/,
    culture: /徐霞客|黄帝|画派|徽州|徽商|李白|黟山/,
    scenery: /迎客松|云海|日出|日落|温泉|瀑布|奇松/,
    peak: /海拔|莲花峰|光明顶|天都峰|飞来石|始信峰|猴子观海/,
    general: /黄山|景区|推荐|建议/
  };
  const pattern = patterns[focus] || patterns.general;
  const matched = sentences.find((sentence) => pattern.test(sentence));
  return matched || sentences[0] || snippets[0] || '';
}

function detectPreference(question) {
  const q = String(question || '');
  if (/老人|长辈|父母|爸妈|孩子|儿童|亲子|小孩/.test(q)) return '轻松少爬升、避开险段';
  if (/摄影|拍照|晚霞|日出|云海/.test(q)) return '兼顾日出日落机位和光线时段';
  if (/第一次|初次|经典/.test(q)) return '经典主线，覆盖迎客松与光明顶';
  if (/深度|徒步|体力好|特种兵/.test(q)) return '深度徒步，串联西海大峡谷和主要峰林';
  return '节奏适中，兼顾经典景点与体力分配';
}

export function generateLocalReply({ question, contextChunks = [], locationContext = null, userProfile = null, intent = 'general' }) {
  const focus = detectFocus(question);
  const snippets = contextChunks.map((chunk) => chunk.text).filter(Boolean);
  const sourceTitles = [...new Set(contextChunks.map((chunk) => `${chunk.docTitle}·${chunk.section}`))];

  const lines = [];
  const route = locationContext?.route;
  const place = locationContext?.destination || locationContext?.origin;
  const locationPrefix = route
    ? `结合你的位置「${route.origin.name}」与目的地「${route.destination.name}」`
    : locationContext?.type === 'nearby' && place
      ? `结合你的位置「${place.name}」`
      : locationContext?.type === 'place' && place
        ? `关于「${place.name}」`
        : '结合黄山景区资料';
  const profileNote = userProfile?.party ? `，并考虑「${userProfile.party}」的出行特点` : '';
  lines.push(`### 讲解要点\n${locationPrefix}${profileNote}，关于“${question}”，建议关注以下内容：`);

  if (!snippets.length) {
    lines.push('暂未在本地知识库检索到足够匹配的资料。建议补充具体景点、出发位置、游览天数和同行人群，或通过“黄山旅游官方平台”核实最新开放与票价信息。');
  } else {
    const lead = pickLead(snippets, focus);
    lines.push(`\n**核心回答**：${lead}`);

    const extra = snippets
      .filter((text) => text !== lead)
      .flatMap((text) => splitSentences(text))
      .filter((sentence) => sentence.length >= 14 && !lead.includes(sentence))
      .slice(0, 4);
    if (extra.length) {
      lines.push('\n**补充信息**：');
      extra.forEach((sentence) => lines.push(`- ${sentence}`));
    }
  }

  if (locationContext?.route && intent === 'route') {
    const route = locationContext.route;
    lines.push(`\n**位置与路程参考**：从「${route.origin.name}」到「${route.destination.name}」直线距离约 ${route.straightMeters} 米，按山路折算步行约 ${route.walkingMeters} 米，预计 ${route.walkingMinutes} 分钟，整体朝${route.direction}方向。${route.note}`);
  } else if (locationContext?.nearby?.length && intent === 'nearby') {
    const near = locationContext.nearby.slice(0, 3).map((item) => `${item.name}（约 ${item.distanceMeters} 米，${item.direction}方向）`).join('、');
    lines.push(`\n**位置参考**：距离当前位置较近的地点有 ${near}。`);
  }

  if (focus === 'route') {
    lines.push(`\n**行程建议**：${detectPreference(question)}。山上步道台阶多，建议把主要爬升安排在上午，预留午间休息和索道排队时间；如遇雷雨、大风或冰雪，优先调整到室内或平缓路段。`);
  } else if (focus === 'weather' || focus === 'safety') {
    lines.push('\n**安全提醒**：黄山天气变化快，雷雨时远离峰顶、大树和金属护栏；湿滑路段做到“走路不观景、观景不走路”；遇到短尾猴不要投喂或挑衅。');
  } else if (focus === 'ticket') {
    lines.push('\n**出行提醒**：门票、索道和换乘交通建议通过官方渠道提前预约，价格与开放政策以当日公告为准。');
  } else {
    lines.push('\n**实用提醒**：山上与山下温差明显，建议携带保暖外套、雨衣、防滑鞋和饮水；索道遇大风雷雨可能停运，行程中预留机动时间。');
  }

  if (sourceTitles.length) {
    lines.push(`\n> 参考知识：${sourceTitles.slice(0, 5).join('；')}`);
  }
  return lines.join('\n');
}
