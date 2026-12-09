// canvas-ui 回归测试：node tests/run.mjs 直接跑，无需浏览器。
// 用 canvas/document 桩挂载真实库代码，断言节点 rect 与报错行为。
import * as UI from '../canvas-ui.js';
const { createApp, h, jsx, Column, Row, View, Text, Button, Input, Switch, Slider, ScrollList, ScrollView,
        signal, computed, effect, useSignal, useFrame, useAnimatedValue, transformJSX, VERSION } = UI;

/* ---------- 浏览器环境桩 ---------- */
let rafQueue = [];
globalThis.requestAnimationFrame = (fn) => { rafQueue.push(fn); return rafQueue.length; };
globalThis.cancelAnimationFrame = () => {};
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
globalThis.devicePixelRatio = 2;
const listeners = {};
globalThis.document = {
  activeElement: null,
  createElement: () => {
    const el = {
      style: {}, value: '', placeholder: '', selectionStart: 0, selectionEnd: 0,
      parentNode: null, _attrs: {},
      addEventListener() {}, removeEventListener() {},
      focus() { globalThis.document.activeElement = el; },
      blur() { if (globalThis.document.activeElement === el) globalThis.document.activeElement = null; },
      setAttribute(k, v) { el._attrs[k] = String(v); },
      getAttribute(k) { return k in el._attrs ? el._attrs[k] : null; },
      removeAttribute(k) { delete el._attrs[k]; },
      remove() {},
      setSelectionRange() {},
    };
    return el;
  },
  addEventListener: (t, fn) => { (listeners[t] ||= []).push(fn); },
  removeEventListener: () => {},
  body: { appendChild() {} },
};
function fakeCanvas(w = 400, hgt = 600) {
  const ctx = new Proxy({}, {
    get: (t, k) => {
      if (k === 'measureText') return (s) => ({ width: String(s).length * 8 });
      if (k === 'createLinearGradient' || k === 'createRadialGradient')
        return () => ({ addColorStop() {} });
      if (typeof t[k] !== 'undefined') return t[k];
      return () => {};
    },
    set: (t, k, v) => { t[k] = v; return true; },
  });
  const cbs = {};
  const parent = { style: {}, appendChild(el) { el.parentNode = parent; },
    removeChild(el) { el.parentNode = null; } };
  return {
    width: 0, height: 0, style: {}, _cbs: cbs, _attrs: {}, textContent: '',
    parentNode: parent,
    setAttribute(k, v) { this._attrs[k] = String(v); },
    getAttribute(k) { return k in this._attrs ? this._attrs[k] : null; },
    getContext: () => ctx,
    getBoundingClientRect: () => ({ width: w, height: hgt, left: 0, top: 0 }),
    addEventListener(t, fn) { (cbs[t] ||= []).push(fn); },
    removeEventListener() {},
    setPointerCapture() {},
  };
}
function flushFrames(n = 3) {
  for (let i = 0; i < n; i++) {
    const q = rafQueue; rafQueue = [];
    q.forEach((fn) => fn(performance.now() + i * 16));
  }
}
function mount(App, w, hgt) {
  const app = createApp(fakeCanvas(w, hgt), App);
  flushFrames();
  return app;
}
/* 向 canvas 派发指针/滚轮事件（坐标即 CSS 像素，桩的 rect 在原点） */
function fire(app, type, ev) {
  (app.canvas._cbs[type] || []).forEach((fn) => fn({
    pointerId: 1, pointerType: 'mouse', preventDefault() {}, ...ev,
    clientX: ev.x ?? 0, clientY: ev.y ?? 0,
  }));
  flushFrames();
}
function clickAt(app, x, y) {
  fire(app, 'pointerdown', { x, y });
  fire(app, 'pointerup', { x, y });
}
function findAll(node, type, out = []) {
  if (!node) return out;
  if (node.type === type) out.push(node);
  (node.children || []).forEach((c) => findAll(c, type, out));
  return out;
}

/* ---------- 断言工具 ---------- */
let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) { pass++; } else { fail++; console.log('FAIL:', name); }
}
function eq(a, b, name) { ok(a === b, `${name}（期望 ${b}，实际 ${a}）`); }
function throws(fn, pattern, name) {
  try { fn(); ok(false, name + '（没报错）'); }
  catch (e) { ok(pattern.test(e.message), `${name}（错误信息：${e.message}）`); }
}

/* ---------- 版本与导出 ---------- */
eq(VERSION, '1.2.1', '版本号');
for (const n of ['createApp','render','signal','computed','effect','useSignal',
  'jsx','jsxs','h','Column','Row','View','Text','Button','Input',
  'Switch','Slider','ScrollList','ScrollView','Image','Spacer','transformJSX',
  'useFrame','useAnimatedValue'])
  ok(typeof UI[n] === 'function', '导出 ' + n);

ok(UI.Fragment !== undefined, '导出 Fragment');

/* ---------- signals ---------- */
const s = signal(1);
const d = computed(() => s.get() * 2);
eq(d.get(), 2, 'computed 初值');
s.set(5); eq(d.get(), 10, 'computed 跟随');
s.set((c) => c + 1); eq(s.get(), 6, 'signal 函数式 set');
let effectRuns = 0;
effect(() => { s.get(); effectRuns++; });
s.set(7); ok(effectRuns >= 2, 'effect 重新运行');

/* ---------- 基础布局：width 是 border-box、Column 默认 stretch ---------- */
{
  const app = mount(() => h(Column, { padding: 24 },
    h(View, { width: 100, height: 40, padding: 10, background: '#eee' },
      h(Text, null, 'hi'))));
  const view = findAll(app.root, 'View')[0];
  eq(view.rect.w, 100, 'width=100 外框总宽');
  eq(view.rect.x, 24, 'padding 定位');
  app.destroy();
}
{
  const app = mount(() => h(Column, { padding: 20 },
    h(View, { height: 30, background: '#eee' })));
  eq(findAll(app.root, 'View')[0].rect.w, 360, 'Column 里默认 stretch 占满父宽');
  app.destroy();
}
{
  const app = mount(() => h(Row, { gap: 8 },
    h(View, { width: 80, height: 30 }),
    h(View, { flex: 1, height: 30 })));
  const [a, b] = findAll(app.root, 'View');
  eq(a.rect.w, 80, 'Row 固定宽');
  eq(b.rect.w, 400 - 80 - 8, 'Row flex 占剩余');
  app.destroy();
}

/* ---------- v1.0.1：数值字符串转换 ---------- */
{
  const app = mount(() => h(Column, { padding: 24, gap: 12 },
    h(View, { height: '1', background: '#451256' },
      h(Text, { size: 24, weight: 700, color: 'white' }, '计数 0')),
    h(Button, { onClick: () => {} }, '+1')));
  const btn = findAll(app.root, 'Button')[0];
  eq(findAll(app.root, 'View')[0].rect.h, 1, 'height="1" 转成 1px');
  eq(btn.rect.y, 37, 'height="1" 时按钮在 y=37（不被字符串拼接推走）');
  app.destroy();
}
throws(() => mount(() => h(View, { height: '100%' })), /height/, 'height="100%" 报错');
throws(() => mount(() => h(View, { width: '100px' })), /width/, 'width="100px" 报错');
throws(() => mount(() => h(Column, { gap: 'abc' })), /gap/, 'gap="abc" 报错');

/* ---------- v1.0.2：未知/拼错 prop ---------- */
throws(() => mount(() => h(View, { widht: 100 })), /width/, 'widht 报错并建议 width');
throws(() => mount(() => h(View, { direction: 'row' })), /Row/, 'direction 提示嵌 Row');
throws(() => mount(() => h(View, { style: { widht: 100 } })), /width/, 'style 内拼错也报错');

/* ---------- v1.0.2：负数校验 ---------- */
throws(() => mount(() => h(View, { width: -100 })), /width/, 'width 负数报错');
throws(() => mount(() => h(Column, { gap: -50 })), /gap/, 'gap 负数报错');
throws(() => mount(() => h(View, { padding: -4 })), /padding/, 'padding 负数报错');
{
  // margin 可以为负
  const app = mount(() => h(Column, null,
    h(View, { height: 40 }), h(View, { height: 40, marginTop: -10 })));
  eq(findAll(app.root, 'View')[1].rect.y, 30, '负 margin 把节点往上拉');
  app.destroy();
}

/* ---------- v1.0.2：margin 真实现 ---------- */
{
  const app = mount(() => h(Column, { gap: 12 },
    h(View, { height: 40, marginTop: 80 }),
    h(View, { height: 40 })));
  const [a, b] = findAll(app.root, 'View');
  eq(a.rect.y, 80, 'marginTop 生效');
  eq(b.rect.y, 80 + 40 + 12, 'margin 与 gap 叠加不折叠');
  app.destroy();
}
{
  const app = mount(() => h(Column, { padding: 20 },
    h(View, { height: 30, marginLeft: 30, marginRight: 10 })));
  const v = findAll(app.root, 'View')[0];
  eq(v.rect.x, 50, '交叉轴 marginLeft 定位');
  eq(v.rect.w, 400 - 40 - 40, 'stretch 时扣掉自己的 margin');
  app.destroy();
}
{
  const app = mount(() => h(Row, null,
    h(View, { width: 100, height: 30, marginRight: 20 }),
    h(View, { width: 50, height: 30 })));
  eq(findAll(app.root, 'View')[1].rect.x, 120, 'Row 里 marginRight 占空间');
  app.destroy();
}

/* ---------- v1.0.2：flexShrink 真实现 ---------- */
{
  const app = mount(() => h(Row, null,
    h(View, { width: 300, height: 30, flexShrink: 1 }),
    h(View, { width: 300, height: 30, flexShrink: 1 })));
  const [a, b] = findAll(app.root, 'View');
  eq(a.rect.w, 200, 'flexShrink 等比压缩 a');
  eq(b.rect.w, 200, 'flexShrink 等比压缩 b');
  app.destroy();
}
{
  const app = mount(() => h(Row, null,
    h(View, { width: 300, height: 30 }),
    h(View, { width: 300, height: 30 })));
  eq(findAll(app.root, 'View')[0].rect.w, 300, 'flexShrink 默认 0 不压缩（旧语义）');
  app.destroy();
}
{
  const app = mount(() => h(Row, null,
    h(View, { width: 300, height: 30, flexShrink: 1, minWidth: 250 }),
    h(View, { width: 300, height: 30, flexShrink: 1 })));
  const [a, b] = findAll(app.root, 'View');
  eq(a.rect.w, 250, 'flexShrink 压到 minWidth 下限');
  eq(b.rect.w, 150, '剩余缺口再分配给兄弟节点');
  app.destroy();
}

/* ---------- v1.0.2：枚举校验 ---------- */
throws(() => mount(() => h(Column, { align: 'centre' })), /align/, 'align="centre" 报错');
throws(() => mount(() => h(Row, { justify: 'spacebetween' })), /justify/, 'justify 拼错报错');
throws(() => mount(() => h(Button, { variant: 'gost' }, 'x')), /variant/, 'variant 拼错报错');
{
  const app = mount(() => h(Column, { align: 'flex-start' },
    h(View, { width: 50, height: 30 })));
  eq(findAll(app.root, 'View')[0].rect.x, 0, 'CSS 写法 flex-start 被接受');
  app.destroy();
}

/* ---------- v1.0.2：checked 只接受布尔 ---------- */
throws(() => mount(() => h(Switch, { checked: 'false' })), /checked/, 'checked="false" 报错');
{
  const app = mount(() => h(Switch, { checked: false }));
  ok(app.root, 'checked={false} 正常');
  app.destroy();
}

/* ---------- transformJSX ---------- */
{
  const out = transformJSX(
    'const x = <Column padding={24} gap={12}><Text size={24}>计数 {n}</Text>' +
    '{ok && <Button onClick={() => go()}>+1</Button>}' +
    '{items.map(t => <Row key={t.id}><Text>{t.name}</Text></Row>)}</Column>');
  ok(out.includes('jsx(Column'), 'transformJSX 元素');
  ok(out.includes('jsx(Button'), 'transformJSX 条件渲染');
  ok(out.includes('jsx(Row'), 'transformJSX map 列表');
  ok(!out.includes('<Column'), 'transformJSX 无残留标签');
}
{
  const out = transformJSX('const x = <><Text>a</Text><Text>b</Text></>');
  ok(out.includes('Fragment'), 'transformJSX Fragment');
}

/* ---------- JSX 链路端到端：计数器 ---------- */
{
  const src = `
    function App() {
      const count = useSignal(0);
      return (
        <Column padding={24} gap={12} align="start">
          <Text size={24} weight={700}>计数 {count.get()}</Text>
          <Button onClick={() => count.set(c => c + 1)}>+1</Button>
        </Column>
      );
    }`;
  const names = Object.keys(UI).filter((n) => n !== 'default');
  const App = new Function(...names, transformJSX(src) + '; return App;')(
    ...names.map((n) => UI[n]));
  const app = mount(App);
  ok(findAll(app.root, 'Button').length === 1, 'JSX 计数器挂载');
  app.destroy();
}


/* ---------- v1.1.0：ScrollView 通用滚动容器 ---------- */
{
  // 内容总高 = padding + 子节点固有高 + margin + gap；容器高不被内容撑大
  const app = mount(() => h(Column, null, h(ScrollView, { height: 200, padding: 10, gap: 10 },
    h(View, { height: 100 }), h(View, { height: 100, marginTop: 20 }), h(View, { height: 100 }))));
  const sv = findAll(app.root, 'ScrollView')[0];
  eq(sv.rect.h, 200, 'ScrollView 容器高固定');
  eq(sv._contentH, 10 + 100 + 10 + 20 + 100 + 10 + 100 + 10, 'ScrollView 内容总高含 padding/margin/gap');
  eq(findAll(app.root, 'View')[0].rect.y, 10, 'ScrollView 首个子节点 y');
  eq(findAll(app.root, 'View')[0].rect.w, 380, 'ScrollView 子节点默认 stretch 占满内容宽');
  app.destroy();
}
{
  // 滚动偏移：子节点 rect 随 scrollY 上移；超界钳制
  const app = mount(() => h(Column, null, h(ScrollView, { height: 200 },
    h(View, { height: 300 }), h(View, { height: 300 }))));
  const sv = findAll(app.root, 'ScrollView')[0];
  sv.state.scrollY = 150; app.relayout(); flushFrames();
  eq(findAll(app.root, 'View')[1].rect.y, 150, '滚动 150 后第二个子节点 y=300-150');
  sv.state.scrollY = 9999; app.relayout(); flushFrames();
  eq(sv.state.scrollY, 400, 'scrollY 钳制到内容高-容器高');
  eq(findAll(app.root, 'View')[1].rect.y, -100, '钳制后子节点 y 正确');
  app.destroy();
}
{
  // 内容变短时钳制
  const many = signal(true);
  const app = mount(() => h(Column, null, h(ScrollView, { height: 200 },
    ...(many.get() ? [h(View, { height: 500 })] : [h(View, { height: 100 })]))));
  const sv = findAll(app.root, 'ScrollView')[0];
  sv.state.scrollY = 300; app.relayout(); flushFrames();
  eq(sv.state.scrollY, 300, '内容够长时 scrollY 保持');
  many.set(false); flushFrames();
  eq(findAll(app.root, 'ScrollView')[0].state.scrollY, 0, '内容变短后 scrollY 钳制回 0');
  app.destroy();
}
{
  // resize 变高时钳制（根 Column 里 flex 占满，改 cssH 模拟窗口变高）
  const app = mount(() => h(Column, null,
    h(ScrollView, { flex: 1 }, h(View, { height: 800 }))), 400, 600);
  const sv = findAll(app.root, 'ScrollView')[0];
  sv.state.scrollY = 200; app.relayout(); flushFrames();
  eq(sv.state.scrollY, 200, 'resize 前 scrollY=200（max=800-600）');
  app.cssH = 900; app.relayout(); flushFrames();
  eq(findAll(app.root, 'ScrollView')[0].state.scrollY, 0, '容器变高到装得下内容后 scrollY 钳制回 0');
  app.destroy();
}
{
  // 命中偏移：滚进来的按钮点得准，滚出去的点不到，视口外的延伸区也点不到
  let clicks = 0;
  const app = mount(() => h(Column, null,
    h(ScrollView, { height: 200 },
      h(View, { height: 300 }),
      h(Button, { height: 50, onClick: () => clicks++ }, '深处按钮'),
      h(View, { height: 300 }))));
  clickAt(app, 200, 100); // 按钮还在视口下方
  eq(clicks, 0, '未滚到时按钮点不到');
  const sv = findAll(app.root, 'ScrollView')[0];
  sv.state.scrollY = 250; app.relayout(); flushFrames();
  // 按钮内容 y=300..350，屏幕 y=50..100
  clickAt(app, 200, 75);
  eq(clicks, 1, '滚进视口后按钮点得准');
  clickAt(app, 200, 225); // 视口下方（ScrollView 高 200），按钮 rect 不在此，但防延伸误点
  eq(clicks, 1, '视口外点击不误触');
  sv.state.scrollY = 400; app.relayout(); flushFrames();
  clickAt(app, 200, 75); // 按钮已滚出视口上方
  eq(clicks, 1, '滚出视口后按钮点不到');
  app.destroy();
}
{
  // 滚轮 + onScroll 通知（非受控）；拖拽滚动且松手不误触 click
  const seen = [];
  let clicks = 0;
  const app = mount(() => h(Column, null, h(ScrollView, { height: 200, onScroll: (v) => seen.push(v) },
    h(Button, { height: 50, onClick: () => clicks++ }, '顶部按钮'),
    h(View, { height: 600 }))));
  fire(app, 'wheel', { x: 200, y: 100, deltaY: 120 });
  const sv = findAll(app.root, 'ScrollView')[0];
  eq(sv.state.scrollY, 120, '滚轮滚动 ScrollView');
  eq(findAll(app.root, 'Button')[0].rect.y, -120, '滚轮后子节点 rect 真的移动（不只是状态）');
  eq(seen[seen.length - 1], 120, 'onScroll 收到新位置');
  fire(app, 'pointerdown', { x: 200, y: 25 });
  fire(app, 'pointermove', { x: 200, y: -75 });
  fire(app, 'pointerup', { x: 200, y: -75 });
  ok(sv.state.scrollY > 120, '拖拽继续滚动');
  eq(clicks, 0, '拖拽滚动后松手不误触按钮 click');
  app.destroy();
}
{
  // 受控 scrollTop：滚轮只调 onScroll，父组件写回才动；越界 prop 显示钳制
  const top = signal(0);
  const app = mount(() => h(Column, null, h(ScrollView, {
      height: 200, scrollTop: top.get(), onScroll: (v) => top.set(v) },
    h(View, { height: 600 }))));
  fire(app, 'wheel', { x: 200, y: 100, deltaY: 90 });
  eq(top.get(), 90, '受控模式滚轮经 onScroll 写回');
  eq(findAll(app.root, 'View')[0].rect.y, -90, '受控 scrollTop 生效于布局');
  top.set(99999); flushFrames();
  eq(findAll(app.root, 'View')[0].rect.y, -400, '受控 scrollTop 越界显示钳制');
  app.destroy();
}
{
  // 嵌套滚轮链：内层 ScrollList 先滚，到边界剩余传外层 ScrollView
  const app = mount(() => h(Column, null, h(ScrollView, { height: 300 },
    h(View, { height: 100 }),
    h(ScrollList, { height: 100, rowHeight: 50,
      items: Array.from({ length: 10 }, (_, i) => i),
      renderItem: (i) => h(Text, null, '行' + i) }),
    h(View, { height: 500 }))));
  const outer = findAll(app.root, 'ScrollView')[0];
  const inner = findAll(app.root, 'ScrollList')[0];
  // 内层 maxScroll = 10*50-100 = 400；一次滚 500：内层吃 400，外层吃 100
  fire(app, 'wheel', { x: 200, y: 150, deltaY: 500 });
  eq(inner.state.scrollY, 400, '嵌套滚轮内层先到边界');
  eq(outer.state.scrollY, 100, '剩余 delta 传给外层');
  // 反向：内层先回，剩余传外层
  fire(app, 'wheel', { x: 200, y: 50, deltaY: -450 }); // 外层已滚 100，内层此时屏幕 y=0..100
  eq(inner.state.scrollY, 0, '反向滚轮内层先回顶');
  eq(outer.state.scrollY, 50, '反向剩余传外层');
  app.destroy();
}
{
  // 嵌套 ScrollView 套 ScrollView；内层不超高时滚轮直接滚外层
  const app = mount(() => h(Column, null, h(ScrollView, { height: 300 },
    h(ScrollView, { height: 100 }, h(View, { height: 80 })),
    h(View, { height: 500 }))));
  const [outer, inner] = findAll(app.root, 'ScrollView');
  fire(app, 'wheel', { x: 200, y: 50, deltaY: 60 });
  eq(inner.state.scrollY || 0, 0, '内层不超高不滚');
  eq(outer.state.scrollY, 60, '滚轮落到外层');
  app.destroy();
}
{
  // 内容比容器矮：justify center 生效；不滚
  const app = mount(() => h(Column, null, h(ScrollView, { height: 300, justify: 'center' },
    h(View, { height: 100 }))));
  eq(findAll(app.root, 'View')[0].rect.y, 100, '内容矮时 justify center 居中');
  fire(app, 'wheel', { x: 200, y: 150, deltaY: 60 });
  eq(findAll(app.root, 'ScrollView')[0].state.scrollY || 0, 0, '内容不超高时滚轮不滚');
  app.destroy();
}
{
  // resetScroll 变化回顶（与 ScrollList 同语义）
  const tab = signal('a');
  const app = mount(() => h(Column, null, h(ScrollView, { height: 200, resetScroll: tab.get() },
    h(View, { height: 600 }))));
  const sv = findAll(app.root, 'ScrollView')[0];
  sv.state.scrollY = 200;
  tab.set('b'); flushFrames();
  eq(findAll(app.root, 'ScrollView')[0].state.scrollY, 0, 'resetScroll 变化回顶');
  app.destroy();
}
// ScrollView 报错类：未知 prop / 横向 / flex 子节点 / 类型
throws(() => mount(() => h(ScrollView, { widht: 100 })), /width/, 'ScrollView widht 报错并建议');
throws(() => mount(() => h(ScrollView, { direction: 'row' })), /纵向/, 'ScrollView direction 提示只做纵向');
throws(() => mount(() => h(ScrollView, { horizontal: true })), /横向/, 'horizontal 提示不支持');
throws(() => mount(() => h(ScrollView, { overflowY: 'auto' })), /ScrollView/, 'overflowY 提示用 ScrollView');
throws(() => mount(() => h(ScrollView, { height: 200 }, h(View, { flex: 1 }))),
  /flex/, 'ScrollView 直接子节点 flex 报错');
throws(() => mount(() => h(ScrollView, { height: 200 }, h(SpacerShim(), null))),
  /未知组件/, '未知组件仍报错');
throws(() => mount(() => h(ScrollView, { height: 200, scrollTop: '100px' })),
  /scrollTop/, 'scrollTop="100px" 报错');
throws(() => mount(() => h(ScrollView, { height: 200, onScroll: 'x' })),
  /onScroll/, 'onScroll 非函数报错');
throws(() => mount(() => h(ScrollView, { height: 200, scrollbar: 'false' })),
  /scrollbar/, 'scrollbar="false" 报错');
function SpacerShim() { return null; }
{
  // flex 用在更深层固定高容器里不受影响；scrollTop 纯数字字符串转换
  const app = mount(() => h(Column, null, h(ScrollView, { height: 200, scrollTop: '50' },
    h(View, { height: 100 }, h(Row, null, h(View, { flex: 1, height: 20 }))),
    h(View, { height: 400 }))));
  eq(findAll(app.root, 'View')[0].rect.y, -50, 'scrollTop="50" 自动转换且生效');
  app.destroy();
}
{
  // JSX 链路：ScrollView 在 transformJSX 里可用
  const src = `function App() { return (
    <ScrollView height={200} padding={16} gap={12}>
      <Text size={20} weight={700}>标题</Text>
      <View height={400} background="chip" radius={12} />
      <Button onClick={() => {}}>底部按钮</Button>
    </ScrollView>); }`;
  const names = Object.keys(UI).filter((n) => n !== 'default');
  const App = new Function(...names, transformJSX(src) + '; return App;')(
    ...names.map((n) => UI[n]));
  const app = mount(App);
  eq(findAll(app.root, 'ScrollView').length, 1, 'JSX ScrollView 挂载');
  ok(findAll(app.root, 'ScrollView')[0]._contentH > 200, 'JSX ScrollView 内容超高可滚');
  app.destroy();
}

/* ---------- 无障碍：隐藏 input 不能 aria-hidden + focus ---------- */
{
  const app = mount(() => h(Column, { padding: 20, gap: 12 },
    h(Input, { placeholder: '请输入昵称', height: 40 }),
    h(Input, { label: '邮箱地址', placeholder: 'name@example.com', height: 40 }),
    h(Input, { height: 40 })));
  const hidden = app._hiddenInput;
  ok(hidden, '隐藏 input 存在');
  eq(hidden.getAttribute('aria-hidden'), null, '隐藏 input 无 aria-hidden');
  eq(hidden.tabIndex, -1, '隐藏 input tabindex=-1（不进 Tab 序）');
  eq(hidden.getAttribute('aria-label'), '文本输入', '未聚焦时通用可访问名称');
  eq(app.canvas.getAttribute('aria-label'), 'Canvas 应用界面', 'canvas 默认 aria-label');
  const inputs = findAll(app.root, 'Input');
  eq(inputs.length, 3, '三个 Input 挂载');
  const clickInput = (n) => clickAt(app, n.rect.x + 10, n.rect.y + n.rect.h / 2);
  clickInput(inputs[0]);
  eq(document.activeElement, hidden, '点 Input 后隐藏 input 真获得焦点');
  eq(hidden.getAttribute('aria-hidden'), null, '聚焦后仍无 aria-hidden（不触发 Chrome 拦截）');
  eq(hidden.getAttribute('aria-label'), '请输入昵称', 'aria-label 同步 placeholder');
  eq(hidden.placeholder, '请输入昵称', 'placeholder 同步到隐藏 input');
  clickInput(inputs[1]);
  eq(hidden.getAttribute('aria-label'), '邮箱地址', 'label 优先于 placeholder 作可访问名称');
  clickInput(inputs[2]);
  eq(hidden.getAttribute('aria-label'), '文本输入', '无 label/placeholder 时回通用名');
  eq(hidden.placeholder, '', 'placeholder 清空不残留');
  app.destroy();
}
{
  // 用户自己给 canvas 设了 aria-label，库不覆盖
  const c = fakeCanvas(400, 600);
  c.setAttribute('aria-label', '我的应用');
  const app = createApp(c, () => h(Column, null, h(Text, null, 'hi')));
  flushFrames();
  eq(c.getAttribute('aria-label'), '我的应用', '用户 aria-label 不被覆盖');
  app.destroy();
}
throws(() => mount(() => h(Column, null, h(Input, { label: {} }))),
  /label/, 'Input label 非字符串报错');

/* ---------- v1.2.0 动画：useFrame / useAnimatedValue / offset ---------- */
{
  // useFrame 每帧回调；组件消失后自动注销
  let frames = 0;
  const show = signal(true);
  function Ticker() { useFrame(() => { frames++; }); return h(Text, null, 'tick'); }
  const app = mount(() => h(Column, null, show.get() ? h(Ticker) : h(Text, null, 'gone')));
  const before = frames;
  flushFrames(5);
  ok(frames > before, 'useFrame 每帧被调用');
  show.set(false); flushFrames(2);
  const afterHide = frames;
  flushFrames(5);
  eq(frames, afterHide, '组件消失后 useFrame 自动注销');
  app.destroy();
}
{
  // useAnimatedValue：animateTo 补间到终点 + onDone；stop 停住
  let avRef = null, done = 0;
  function Box() {
    const y = useAnimatedValue(0); avRef = y;
    return h(View, { width: 50, height: 50, offsetY: y.get(), background: 'card' });
  }
  const app = mount(() => h(Column, { padding: 10 }, h(Box)));
  avRef.animateTo(100, { duration: 160, easing: 'linear', onDone: () => done++ });
  ok(avRef.animating, 'animateTo 后 animating=true');
  flushFrames(20);
  eq(avRef.peek(), 100, '补间到达终点');
  eq(done, 1, 'onDone 调用一次');
  ok(!avRef.animating, '结束后 animating=false');
  avRef.animateTo(0, { duration: 10000, easing: 'linear' });
  flushFrames(3); avRef.stop();
  const stoppedAt = avRef.peek();
  flushFrames(5);
  eq(avRef.peek(), stoppedAt, 'stop 后数值不再变化');
  avRef.set(42); eq(avRef.peek(), 42, 'set 直接跳值');
  throws(() => avRef.animateTo(1, { easing: 'bounce' }), /easing/, '未知 easing 报错列合法值');
  throws(() => avRef.animateTo(1, { duration: -5 }), /duration/, '负 duration 报错');
  throws(() => avRef.animateTo(1, { delay: 10 }), /未知 option/, '未知 option 报错');
  app.destroy();
}
{
  // offsetX/offsetY：不参与布局（邻居不动），命中跟随偏移
  let clicks = 0;
  const app = mount(() => h(Column, { padding: 0, gap: 0 },
    h(Button, { height: 40, offsetY: 100, onClick: () => clicks++ }, '挪走的按钮'),
    h(Text, { height: 20 }, '邻居')));
  const btn = findAll(app.root, 'Button')[0];
  const txt = findAll(app.root, 'Text')[0];
  eq(txt.rect.y, 40, 'offset 不影响邻居布局');
  clickAt(app, 60, 20);           // 原位置
  eq(clicks, 0, 'offset 后原位置点不到');
  clickAt(app, 60, 120);          // 偏移后位置
  eq(clicks, 1, 'offset 后新位置点得到');
  app.destroy();
}
throws(() => mount(() => h(Column, null, h(View, { offsetZ: 5 }))),
  /offset/, '未知 offsetZ 报错并建议');



/* ---------- v1.2.1 flex 子节点按剩余空间测量 ---------- */
{
  const long = '这是一条比较长的剪贴内容，用来验证变高卡片：历史条目长短不一，长的能有好几行，信件卡片要能自己撑高。';
  const app = mount(() => h(Column, { padding: 16 },
    h(Row, { gap: 10, align: 'start' },
      h(Column, { flex: 1, gap: 6 }, h(Text, { wrap: true, size: 15, lineHeight: 22 }, long)),
      h(Column, { width: 44 }, h(View, { width: 40, height: 48, background: 'chip' })))));
  const texts = findAll(app.root, 'Text');
  const stamp = findAll(app.root, 'View')[0];
  ok(texts[0]._lines.length > 1, 'flex 列长文本换行（行数 ' + texts[0]._lines.length + '）');
  ok(texts[0].rect.x + texts[0].rect.w <= stamp.rect.x + 1, '文本不溢出到邮票列');
  ok(stamp.rect.x + stamp.rect.w <= 400 - 16 + 1, '邮票列不被挤出容器');
  ok(texts[0].rect.h >= 44, '变高卡片高度随行数撑高');
  app.destroy();
}

console.log(`\n${pass} 通过，${fail} 失败`);
process.exit(fail ? 1 : 0);
