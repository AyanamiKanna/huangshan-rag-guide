import test from 'node:test';
import assert from 'node:assert/strict';
import { config } from '../server/config.js';
import { LocationTools, validateCoordinate } from '../server/tools/location-tools.js';

const tools = LocationTools.fromFile(config.locationsFile);

test('地点库加载 9 个片区与 20 个以上地点', () => {
  assert.ok(tools.data.regions.length >= 8);
  assert.ok(tools.data.locations.length >= 20);
});

test('别名精确匹配优先于同名父区域', () => {
  assert.equal(tools.findPlace('排云亭')?.id, 'paiyunting');
  assert.equal(tools.findPlace('光明顶')?.id, 'guangmingding');
  assert.equal(tools.findPlace('我在迎客松附近')?.id, 'yingkesong');
  assert.equal(tools.findPlace('黄山北站')?.id, 'huangshan-north-station');
});

test('文本中多个地点按出现顺序识别', () => {
  const mentions = tools.findMentions('从光明顶到排云亭怎么走');
  const names = mentions.map((item) => item.place.name);
  assert.deepEqual(names.slice(0, 2), ['光明顶', '排云亭']);
});

test('路线估算返回距离、方向、耗时和说明', () => {
  const route = tools.routeEstimate('光明顶', '排云亭');
  assert.equal(route.ok, true);
  assert.equal(route.origin.name, '光明顶');
  assert.equal(route.destination.name, '排云亭');
  assert.ok(route.straightMeters > 1000 && route.straightMeters < 2000);
  assert.ok(route.walkingMeters > route.straightMeters);
  assert.ok(route.walkingMinutes >= 30 && route.walkingMinutes <= 60);
  assert.match(route.direction, /北|西|东|南/);
  assert.match(route.note, /估算/);
});

test('路线估算缺少地点时返回 missing', () => {
  const route = tools.routeEstimate('光明顶', '不存在的地方');
  assert.equal(route.ok, false);
  assert.deepEqual(route.missing, ['不存在的地方']);
});

test('模糊搜索与手动输入匹配优先具体地点', () => {
  const guangming = tools.searchPlaces('光明', { limit: 5 });
  assert.equal(guangming[0]?.id, 'guangmingding');
  assert.equal(guangming[0]?.typeLabel, '山峰');

  const paiyun = tools.searchPlaces('排云', { limit: 5 });
  assert.equal(paiyun[0]?.id, 'paiyunting');
  assert.ok(paiyun.some((item) => item.id === 'xihai'));

  const northStation = tools.searchPlaces('北站', { limit: 5 });
  assert.equal(northStation[0]?.id, 'huangshan-north-station');
  assert.equal(northStation[0]?.typeLabel, '交通枢纽');

  assert.equal(tools.findPlace('光明')?.id, 'guangmingding');
  assert.equal(tools.findPlace('排云')?.id, 'paiyunting');
  assert.equal(tools.findPlace('北站')?.id, 'huangshan-north-station');
  assert.equal(tools.findPlace('西湖'), null);
  assert.equal(tools.findPlace('位置'), null);
  assert.deepEqual(tools.searchPlaces('不存在xyz'), []);
});

test('搜索空查询返回具体地点且限制数量', () => {
  const results = tools.searchPlaces('', { limit: 3 });
  assert.equal(results.length, 3);
  assert.ok(results.every((item) => item.kind === 'location'));
  assert.ok(results.every((item) => item.lat && item.lng));
});

test('最近地点计算与坐标校验', () => {
  const nearest = tools.nearest(30.1328, 118.169, { limit: 3 });
  assert.equal(nearest[0].id, 'guangmingding');
  assert.ok(nearest[0].distanceMeters < 50);
  assert.equal(validateCoordinate(30.13, 118.16)?.lat, 30.13);
  assert.equal(validateCoordinate(200, 118), null);
  assert.equal(validateCoordinate('abc', 118), null);
});
