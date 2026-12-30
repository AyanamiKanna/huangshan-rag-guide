import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const appSource = fs.readFileSync(path.resolve('public/app.js'), 'utf8');

function loadPureHelpers() {
  const start = appSource.indexOf('function escapeHtml');
  const end = appSource.indexOf('async function api');
  assert.ok(start !== -1 && end > start, '未找到纯函数区域');
  const snippet = appSource.slice(start, end)
    .replace(/function showToast[\s\S]*?\n}\n/, '');
  const sandbox = {};
  vm.runInNewContext(`${snippet}; globalThis.__exports = { escapeHtml, renderMarkdown };`, sandbox);
  return sandbox.__exports;
}

test('escapeHtml 正确转义特殊字符，防止 XSS', () => {
  const { escapeHtml } = loadPureHelpers();
  assert.equal(escapeHtml('<img src=x onerror="alert(1)">'), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
  assert.equal(escapeHtml("a & 'b'"), 'a &amp; &#39;b&#39;');
});

test('renderMarkdown 渲染标题、加粗、列表与引用', () => {
  const { renderMarkdown } = loadPureHelpers();
  const html = renderMarkdown('### 讲解要点\n**核心回答**：测试\n- 第一条\n- 第二条\n> 参考知识：文档A');
  assert.match(html, /<h3>讲解要点<\/h3>/);
  assert.match(html, /<strong>核心回答<\/strong>/);
  assert.match(html, /<ul><li>第一条<\/li><li>第二条<\/li><\/ul>/);
  assert.match(html, /<blockquote>参考知识：文档A<br><\/blockquote>/);
});

test('renderMarkdown 对脚本内容进行转义', () => {
  const { renderMarkdown } = loadPureHelpers();
  const html = renderMarkdown('<script>alert(1)</script>');
  assert.ok(!html.includes('<script>'));
  assert.match(html, /&lt;script&gt;/);
});

test('前端静态文件包含所有关键元素与接口路径', () => {
  const html = fs.readFileSync(path.resolve('public/index.html'), 'utf8');
  const css = fs.readFileSync(path.resolve('public/styles.css'), 'utf8');
  for (const id of ['sidebar', 'sessionList', 'locationSlots', 'messages', 'composer', 'mapSvg', 'traceList', 'sourceList', 'locationModal']) {
    assert.ok(html.includes(`id="${id}"`), `缺少元素 #${id}`);
  }
  for (const id of ['manualLocationInput', 'manualOriginBtn', 'manualDestinationBtn', 'manualLocationList', 'mapZoomInBtn', 'mapZoomOutBtn', 'mapFitBtn', 'mapZoomIndicator']) {
    assert.ok(html.includes(`id="${id}"`), `缺少手动输入或地图缩放元素 #${id}`);
  }
  for (const endpoint of ['/api/config', '/api/stats', '/api/places', '/api/sessions', '/api/chat/stream', '/api/places/search']) {
    assert.ok(appSource.includes(endpoint), `缺少接口调用 ${endpoint}`);
  }
  assert.ok(appSource.includes('navigator.geolocation'), '缺少设备定位容错逻辑');
  assert.ok(appSource.includes('location_check'), '缺少位置缺失事件处理');
  assert.ok(appSource.includes('bindMapGestures'), '缺少地图缩放/平移手势绑定');
  assert.ok(appSource.includes("svg.addEventListener('wheel'"), '缺少地图滚轮缩放');
  assert.ok(appSource.includes("window.addEventListener('pointermove'"), '缺少地图拖拽平移');
  assert.ok(appSource.includes("svg.addEventListener('dblclick'"), '缺少地图双击缩放');
  assert.ok(css.includes('touch-action: none'), '地图缺少触控手势样式');
  assert.ok(html.includes('viewBox="0 0 460 360"'), '地图 SVG viewBox 不正确');
  assert.ok(appSource.includes('state.pendingLocation = remainingMissing.length'), '缺少双槽位位置挂起状态处理');
  assert.ok(appSource.includes('searchManualInModal'), '缺少弹窗手动输入搜索逻辑');
  assert.ok(appSource.includes('renderManualResultCard'), '缺少手动输入候选卡片');
});
