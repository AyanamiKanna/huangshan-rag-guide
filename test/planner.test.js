import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeIntent, extractLocationEntities, detectUserProfile, extractTimeInfo } from '../server/agent/planner.js';

test('路线意图抽取起点和终点', () => {
  const result = analyzeIntent('从光明顶到排云亭怎么走？');
  assert.equal(result.intent, 'route');
  assert.equal(result.needsLocation, true);
  const origin = result.explicitEntities.find((item) => item.role === 'origin');
  const destination = result.explicitEntities.find((item) => item.role === 'destination');
  assert.equal(origin?.name, '光明顶');
  assert.equal(destination?.name, '排云亭');
});

test('只提到目的地时判定为路线并等待起点', () => {
  const result = analyzeIntent('我想去排云亭，怎么走？');
  assert.equal(result.intent, 'route');
  assert.equal(result.explicitEntities.length, 1);
  assert.equal(result.explicitEntities[0].role, 'destination');
  assert.equal(result.explicitEntities[0].name, '排云亭');
});

test('附近意图抽取位置', () => {
  const result = analyzeIntent('我在光明顶，附近有什么？');
  assert.equal(result.intent, 'nearby');
  assert.equal(result.explicitEntities[0].name, '光明顶');
  assert.equal(result.explicitEntities[0].role, 'origin');
});

test('行程规划不被误判为地点路线', () => {
  const result = analyzeIntent('带老人游黄山路线怎么安排比较轻松？');
  assert.equal(result.intent, 'general');
  assert.equal(result.needsLocation, false);
});

test('普通知识问答不需要位置', () => {
  const result = analyzeIntent('黄山门票多少钱？');
  assert.equal(result.needsLocation, false);
  assert.equal(result.intent, 'general');
});

test('地点实体抽取支持“我在/想去/在哪里”句式', () => {
  assert.equal(extractLocationEntities('我在光明顶')[0].name, '光明顶');
  assert.equal(extractLocationEntities('我想去西海大峡谷')[0].name, '西海大峡谷');
  assert.equal(extractLocationEntities('迎客松在哪里')[0].name, '迎客松');
});

test('用户画像与时间信息抽取', () => {
  const profile = detectUserProfile('带老人周末两日游，想轻松一点', {});
  assert.equal(profile.party, '带老人同行');
  assert.equal(profile.days, 2);
  assert.equal(profile.pace, '轻松节奏');
  const time = extractTimeInfo('明天去黄山，11月2日出发', {});
  assert.equal(time.day, '明天');
  assert.equal(time.date, '11月2日');
});
