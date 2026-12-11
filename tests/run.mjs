// canvas-ui 回归测试：node tests/run.mjs 直接跑，无需浏览器。
// 用 canvas/document 桩挂载真实库代码，断言节点 rect 与报错行为。
import * as UI from '../canvas-ui.js';
const { createApp, h, jsx, Column, Row, View, Text, Button, Input, Switch, Slider, ScrollList, ScrollView,
        signal, computed, effect, useSignal, useFrame, useAnimatedValue, transformJSX, VERSION, Navigator, useNavigation } = UI;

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
  const fills = [];   // ctx.fill() 时的 fillStyle 序列（断言绘制顺序）
  const clips = { n: 0 };
  const ctx = new Proxy({}, {
    get: (t, k) => {
      if (k === 'measureText') return (s) => ({ width: String(s).length * 8 });
      if (k === 'createLinearGradient' || k === 'createRadialGradient')
        return () => ({ addColorStop() {} });
      if (k === 'fill') return () => { fills.push(t.fillStyle); };
      if (k === 'clip') return () => { clips.n++; };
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
    _fills: fills, _clips: clips,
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
eq(VERSION, '1.4.2', '版本号');
for (const n of ['createApp','render','signal','computed','effect','useSignal',
  'jsx','jsxs','h','Column','Row','View','Text','Button','Input',
  'Switch','Slider','ScrollList','ScrollView','Image','Spacer','transformJSX',
  'useFrame','useAnimatedValue','Navigator','useNavigation'])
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


/* ---------- v1.3.0 浮层：absolute / fixed / zIndex ---------- */
{
  // 脱离流：不占父空间、不撑大父 intrinsic、兄弟位置不受影响
  const app = mount(() => h(Column, { padding: 10, gap: 10 },
    h(View, { height: 40, background: '#111' }),
    h(View, { position: 'absolute', top: 5, right: 5, width: 60, height: 60, background: '#222' }),
    h(View, { height: 40, background: '#333' })));
  const [a, badge, b] = findAll(app.root, 'View');
  eq(a.rect.y, 10, 'absolute 不影响前兄弟');
  eq(b.rect.y, 10 + 40 + 10, 'absolute 不占 gap/流内空间');
  eq(badge.rect.x, 400 - 5 - 60, 'absolute right 定位（基准=根）');
  eq(badge.rect.y, 5, 'absolute top 定位');
  app.destroy();
}
{
  // intrinsic：父高度只算流内子节点
  const app = mount(() => h(Column, { align: 'start' },
    h(View, { width: 100, background: '#111' },
      h(View, { height: 30 }),
      h(View, { position: 'absolute', top: 0, left: 0, width: 50, height: 200 }))));
  eq(findAll(app.root, 'View')[0].rect.h, 30, 'absolute 不撑大父 intrinsic 高');
  app.destroy();
}
{
  // 定位基准：最近 relative 祖先；left+right 拉伸；top+bottom 拉伸
  const app = mount(() => h(Column, { padding: 20 },
    h(View, { position: 'relative', height: 100, background: '#111' },
      h(View, { position: 'absolute', left: 10, right: 30, top: 10, bottom: 20, background: '#222' }),
      h(View, { position: 'absolute', right: -6, top: -6, width: 20, height: 20, background: '#333' }))));
  const [, stretch, corner] = findAll(app.root, 'View');
  eq(stretch.rect.x, 20 + 10, 'left+right 拉伸 x（相对 relative 祖先）');
  eq(stretch.rect.w, 360 - 10 - 30, 'left+right 拉伸宽');
  eq(stretch.rect.y, 20 + 10, 'top+bottom 拉伸 y');
  eq(stretch.rect.h, 100 - 10 - 20, 'top+bottom 拉伸高');
  eq(corner.rect.x, 20 + 360 + 6 - 20, '负 right 角标探出基准框');
  eq(corner.rect.y, 20 - 6, '负 top 角标探出基准框');
  app.destroy();
}
{
  // 单边+内容尺寸；都不给贴左上；margin 生效（边定 margin 外框）
  const app = mount(() => h(Column, null,
    h(View, { position: 'relative', height: 200 },
      h(View, { position: 'absolute', bottom: 10, right: 10, width: 50, height: 30 }),
      h(View, { position: 'absolute', width: 50, height: 30 }),
      h(View, { position: 'absolute', top: 0, left: 0, width: 50, height: 30, marginTop: 8, marginLeft: 6 }))));
  const [, br, tl, mg] = findAll(app.root, 'View');
  eq(br.rect.x, 400 - 10 - 50, 'right+width 定位');
  eq(br.rect.y, 200 - 10 - 30, 'bottom+height 定位');
  eq(tl.rect.x, 0, '都不给默认贴左');
  eq(tl.rect.y, 0, '都不给默认贴上');
  eq(mg.rect.x, 6, 'absolute marginLeft 生效');
  eq(mg.rect.y, 8, 'absolute marginTop 生效');
  app.destroy();
}
{
  // 嵌套 absolute：内层以 absolute 父为基准
  const app = mount(() => h(Column, null,
    h(View, { position: 'absolute', left: 100, top: 100, width: 120, height: 80 },
      h(View, { position: 'absolute', right: 4, bottom: 4, width: 20, height: 20 }))));
  const inner = findAll(app.root, 'View')[1];
  eq(inner.rect.x, 100 + 120 - 4 - 20, '嵌套 absolute 以父为基准 x');
  eq(inner.rect.y, 100 + 80 - 4 - 20, '嵌套 absolute 以父为基准 y');
  app.destroy();
}
{
  // z 序绘制：默认流内 < absolute < 后写 absolute；zIndex 可跨越默认
  const app = mount(() => h(Column, null,
    h(View, { position: 'absolute', left: 0, top: 0, width: 100, height: 100, background: '#abs1' }),
    h(View, { width: 100, height: 100, background: '#flow' }),
    h(View, { position: 'absolute', left: 0, top: 0, width: 100, height: 100, background: '#abs2' })));
  app.canvas._fills.length = 0;
  app.repaint(); flushFrames(1);
  const order = app.canvas._fills.filter(c => ['#flow', '#abs1', '#abs2'].includes(c));
  eq(order.join(','), '#flow,#abs1,#abs2', '默认绘制序：流内在下、absolute 在上、后写在上');
  app.destroy();
}
{
  const app = mount(() => h(Column, null,
    h(View, { width: 100, height: 100, background: '#flow', zIndex: 2 }),
    h(View, { position: 'absolute', left: 0, top: 0, width: 100, height: 100, background: '#abs' }),
    h(View, { position: 'absolute', left: 0, top: 0, width: 100, height: 100, background: '#neg', zIndex: -1 })));
  app.canvas._fills.length = 0;
  app.repaint(); flushFrames(1);
  const order = app.canvas._fills.filter(c => ['#flow', '#abs', '#neg'].includes(c));
  eq(order.join(','), '#neg,#abs,#flow', 'zIndex 跨越默认层（负沉底、流内 2 盖住默认 absolute）');
  app.destroy();
}
{
  // 命中逆绘制序：浮层挡下层；遮罩点外关闭、菜单上点击不穿透
  let under = 0, mask = 0, menu = 0;
  const open = signal(true);
  const app = mount(() => h(Column, null,
    h(Button, { height: 600, onClick: () => under++ }, '下层按钮'),
    open.get() ? h(View, { position: 'fixed', left: 0, right: 0, top: 0, bottom: 0,
      background: 'rgba(0,0,0,0.4)', zIndex: 10,
      onClick: () => { mask++; open.set(false); } }) : null,
    open.get() ? h(View, { position: 'fixed', left: 16, right: 16, bottom: 16, height: 120,
      background: '#menu', zIndex: 11, onClick: () => menu++ }) : null));
  clickAt(app, 200, 100);
  eq(mask, 1, '点遮罩关闭');
  eq(under, 0, '遮罩挡住下层按钮');
  open.set(true); flushFrames();
  clickAt(app, 200, 600 - 16 - 60);
  eq(menu, 1, '点菜单命中菜单');
  eq(mask, 1, '菜单点击不穿透到遮罩');
  eq(under, 0, '菜单挡住下层');
  app.destroy();
}
{
  // ScrollView 内 absolute 随内容滚动；fixed 不跟滚
  const app = mount(() => h(Column, null,
    h(ScrollView, { height: 200 },
      h(View, { height: 600 }),
      h(View, { position: 'absolute', top: 500, left: 10, width: 50, height: 50 }),
      h(View, { position: 'fixed', bottom: 10, right: 10, width: 50, height: 50 }))));
  const [, abs, fixed] = findAll(app.root, 'View');
  eq(abs.rect.y, 500, 'ScrollView 内 absolute 相对内容定位');
  eq(fixed.rect.y, 600 - 10 - 50, 'fixed 相对根定位');
  eq(findAll(app.root, 'ScrollView')[0]._contentH, 600, 'absolute/fixed 不计入 ScrollView 内容高');
  const sv = findAll(app.root, 'ScrollView')[0];
  sv.state.scrollY = 400; app.relayout(); flushFrames();
  const [, abs2, fixed2] = findAll(app.root, 'View');
  eq(abs2.rect.y, 100, 'absolute 随内容滚动');
  eq(fixed2.rect.y, 600 - 10 - 50, 'fixed 不跟滚');
  app.destroy();
}
{
  // fixed 逃逸 clip：被 clip 的祖先裁不掉 fixed（绘制在根层、命中最先）
  let fixedClicks = 0, underClicks = 0;
  const app = mount(() => h(Column, null,
    h(View, { clip: true, radius: 16, height: 100, background: '#card' },
      h(View, { position: 'fixed', left: 0, top: 300, width: 100, height: 50,
        background: '#toast', onClick: () => fixedClicks++ })),
    h(Button, { height: 500, onClick: () => underClicks++ }, '下层')));
  clickAt(app, 50, 320);
  eq(fixedClicks, 1, 'fixed 逃逸祖先 clip 可命中');
  eq(underClicks, 0, 'fixed 挡住下层');
  app.destroy();
}
// 定位校验报错
throws(() => mount(() => h(View, { position: 'absolut' })), /absolute/, 'position 拼错报错列合法值');
throws(() => mount(() => h(View, { top: 10 })), /absolute/, '流内节点传 top 报错指路');
throws(() => mount(() => h(View, { position: 'relative', top: 10 })), /offsetY/, 'relative 传 top 报错指 offsetX/Y');
throws(() => mount(() => h(View, { position: 'absolute', left: 0, right: 0, width: 100 })),
  /冲突/, 'left+right+width 冲突报错');
throws(() => mount(() => h(View, { position: 'absolute', top: 0, bottom: 0, height: 100 })),
  /冲突/, 'top+bottom+height 冲突报错');
throws(() => mount(() => h(View, { position: 'absolute', flex: 1 })), /flex/, 'absolute 传 flex 报错');
throws(() => mount(() => h(View, { position: 'fixed', alignSelf: 'center' })), /alignSelf/, 'fixed 传 alignSelf 报错');
throws(() => mount(() => h(View, { zIndex: 'high' })), /zIndex/, 'zIndex 非数字报错');
throws(() => mount(() => h(View, { position: 'absolute', top: '10px' })), /top/, 'top="10px" 报错');
throws(() => mount(() => h(Column, { position: 'fixed' })), /根节点/, '根节点 fixed 报错');
throws(() => mount(() => h(ScrollList, { height: 100, rowHeight: 50, items: [1],
  renderItem: () => h(View, { position: 'absolute' }) })), /ScrollList/, 'ScrollList 行 absolute 报错');

/* ---------- v1.3.0 clip 裁剪 ---------- */
{
  // clip 子节点：绘制调用 ctx.clip；命中裁剪（探出部分点不到、不挡下层）
  let stripe = 0, under = 0;
  const app = mount(() => h(Column, null,
    h(Button, { height: 300, onClick: () => under++ }, '下层'),
    h(View, { position: 'absolute', left: 0, top: 0, width: 200, height: 100,
        clip: true, radius: 16, background: '#card' },
      h(View, { position: 'absolute', left: 0, right: 0, top: 0, height: 6,
        background: '#stripe', onClick: () => stripe++ }),
      h(View, { position: 'absolute', left: 150, top: 60, width: 120, height: 80,
        background: '#bleed', onClick: () => stripe++ }))));
  ok(app.canvas._clips.n > 0, 'clip 容器绘制时调用 ctx.clip');
  clickAt(app, 100, 3);
  eq(stripe, 1, 'clip 内条纹可点');
  clickAt(app, 240, 100); // bleed 探出卡片右侧的部分
  eq(stripe, 1, 'clip 裁掉部分点不到');
  eq(under, 1, 'clip 裁掉部分不挡下层');
  clickAt(app, 2, 2); // 圆角外
  eq(stripe, 1, '圆角外点不到条纹');
  app.destroy();
}
{
  // 嵌套 clip 叠加：内层探出外层裁剪区同样点不到
  let inner = 0;
  const app = mount(() => h(Column, null,
    h(View, { clip: true, width: 150, height: 150, background: '#outer' },
      h(View, { clip: true, width: 300, height: 100, background: '#innerbox' },
        h(View, { position: 'absolute', left: 200, top: 10, width: 60, height: 40,
          background: '#x', onClick: () => inner++ })))));
  clickAt(app, 220, 30);
  eq(inner, 0, '嵌套 clip：外层裁掉的内层子节点点不到');
  app.destroy();
}
{
  // 无 clip 时探出父框的子节点可点（画得出就点得到）
  let badge = 0;
  const app = mount(() => h(Column, { padding: 20 },
    h(View, { position: 'relative', width: 100, height: 60, background: '#card' },
      h(View, { position: 'absolute', right: -10, top: -10, width: 24, height: 24,
        background: '#badge', onClick: () => badge++ }))));
  clickAt(app, 20 + 100 + 2, 20 - 2);
  eq(badge, 1, '无 clip 时探出角标可点');
  app.destroy();
}
throws(() => mount(() => h(View, { overflow: 'hidden' })), /clip/, 'overflow="hidden" 报错指 clip');
throws(() => mount(() => h(View, { clip: 'true' })), /clip/, 'clip="true" 报错');
throws(() => mount(() => h(ScrollView, { height: 100, clip: true })), /clip/, 'ScrollView 传 clip 报错说明');
throws(() => mount(() => h(Text, { clip: true }, 'x')), /clip/, 'Text 传 clip 报错');

/* ---------- v1.3.0 手势：pointer up/move/cancel、右键 ---------- */
{
  // 事件对象字段 + 冒泡 + stopPropagation
  const seen = [];
  const app = mount(() => h(Column, { padding: 10,
      onPointerDown: (e) => seen.push(['parent-down', e.x, e.y]) },
    h(View, { width: 100, height: 60, background: '#x',
      onPointerDown: (e) => { seen.push(['child-down', e.pointerType, e.pointerId, e.button]); e.stopPropagation(); },
      onPointerUp: (e) => seen.push(['child-up', e.x, e.y]),
      onClick: () => seen.push(['child-click']) })));
  fire(app, 'pointerdown', { x: 30, y: 30, pointerType: 'touch', pointerId: 7 });
  fire(app, 'pointerup', { x: 30, y: 30, pointerType: 'touch', pointerId: 7 });
  eq(seen.map(s => s[0]).join(','), 'child-down,child-up,child-click', 'down/up/click 顺序与 stopPropagation');
  eq(seen[0][1], 'touch', '事件带 pointerType');
  eq(seen[0][2], 7, '事件带 pointerId');
  eq(seen[0][3], 0, '事件带 button');
  app.destroy();
}
{
  // 捕获语义：按下后移出节点，move/up 仍发给按下路径；click 不触发（移动超阈值）
  const seen = [];
  const app = mount(() => h(Column, null,
    h(View, { width: 80, height: 60, background: '#x',
      onPointerMove: (e) => seen.push(['move', e.x]),
      onPointerUp: () => seen.push(['up']),
      onClick: () => seen.push(['click']) })));
  fire(app, 'pointerdown', { x: 40, y: 30 });
  fire(app, 'pointermove', { x: 300, y: 300 });
  fire(app, 'pointerup', { x: 300, y: 300 });
  eq(seen.map(s => s[0]).join(','), 'move,up', '捕获：移出后 move/up 仍到按下目标，无 click');
  eq(seen[0][1], 300, 'move 事件坐标是当前指针位置');
  app.destroy();
}
{
  // hover move（没按下）发给当前命中
  let moves = 0;
  const app = mount(() => h(Column, null,
    h(View, { width: 80, height: 60, background: '#x', onPointerMove: () => moves++ })));
  fire(app, 'pointermove', { x: 40, y: 30 });
  fire(app, 'pointermove', { x: 300, y: 300 });
  eq(moves, 1, 'hover move 只发给命中节点');
  app.destroy();
}
{
  // pointercancel：发 onPointerCancel、不触发 click、长按取消
  const seen = [];
  const app = mount(() => h(Column, null,
    h(View, { width: 80, height: 60, background: '#x',
      onPointerCancel: () => seen.push('cancel'),
      onClick: () => seen.push('click') })));
  fire(app, 'pointerdown', { x: 40, y: 30 });
  fire(app, 'pointercancel', { x: 40, y: 30 });
  eq(seen.join(','), 'cancel', 'pointercancel 不触发 click');
  app.destroy();
}
{
  // 右键：onContextMenu 触发并阻止默认菜单；右键 down/up 不触发 click
  let menu = 0, clicks = 0, prevented = 0;
  const app = mount(() => h(Column, null,
    h(View, { width: 200, height: 100, background: '#x',
      onContextMenu: () => menu++, onClick: () => clicks++ })));
  fire(app, 'pointerdown', { x: 50, y: 50, button: 2 });
  fire(app, 'pointerup', { x: 50, y: 50, button: 2 });
  eq(clicks, 0, '右键不触发 click');
  fire(app, 'contextmenu', { x: 50, y: 50, preventDefault: () => prevented++ });
  eq(menu, 1, '右键触发 onContextMenu');
  eq(prevented, 1, 'onContextMenu 阻止浏览器默认菜单');
  fire(app, 'contextmenu', { x: 350, y: 500, preventDefault: () => prevented++ });
  eq(menu, 1, '空白处右键不触发');
  eq(prevented, 1, '没挂 onContextMenu 的区域不劫持默认菜单');
  app.destroy();
}
throws(() => mount(() => h(View, { onPointerUp: 'x' })), /onPointerUp/, 'onPointerUp 非函数报错');
throws(() => mount(() => h(View, { onMouseDown: () => {} })), /onPointerDown/, 'onMouseDown 报错指 onPointerDown');
throws(() => mount(() => h(View, { longPressDelay: 300 })), /onLongPress/, 'longPressDelay 无 onLongPress 报错');
throws(() => mount(() => h(View, { onLongPress: () => {}, longPressDelay: -5 })),
  /longPressDelay/, 'longPressDelay 负数报错');

/* ---------- v1.3.0 长按（真实定时器，短延迟） ---------- */
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
{
  // 到时立即触发（不等松手）；触发后松手无 click
  let lp = 0, clicks = 0;
  const app = mount(() => h(Column, null,
    h(View, { width: 200, height: 100, background: '#x',
      onLongPress: () => lp++, longPressDelay: 25,
      onClick: () => clicks++ })));
  fire(app, 'pointerdown', { x: 50, y: 50, pointerType: 'touch' });
  await sleep(60);
  eq(lp, 1, '长按到时立即触发（未松手）');
  fire(app, 'pointerup', { x: 50, y: 50, pointerType: 'touch' });
  eq(clicks, 0, '长按触发后松手无 click');
  app.destroy();
}
{
  // 松手取消：短按只触发 click
  let lp = 0, clicks = 0;
  const app = mount(() => h(Column, null,
    h(View, { width: 200, height: 100, background: '#x',
      onLongPress: () => lp++, longPressDelay: 40,
      onClick: () => clicks++ })));
  clickAt(app, 50, 50);
  await sleep(70);
  eq(lp, 0, '松手取消长按');
  eq(clicks, 1, '短按正常 click');
  app.destroy();
}
{
  // 移动超 10px 取消
  let lp = 0;
  const app = mount(() => h(Column, null,
    h(View, { width: 200, height: 100, background: '#x',
      onLongPress: () => lp++, longPressDelay: 25 })));
  fire(app, 'pointerdown', { x: 50, y: 50, pointerType: 'touch' });
  fire(app, 'pointermove', { x: 50, y: 75, pointerType: 'touch' });
  await sleep(60);
  eq(lp, 0, '移动超阈值取消长按');
  fire(app, 'pointerup', { x: 50, y: 75, pointerType: 'touch' });
  app.destroy();
}
{
  // 滚动拖拽取消：卡片在可滚 ScrollView 里，拖动滚动不误触长按
  let lp = 0;
  const app = mount(() => h(Column, null,
    h(ScrollView, { height: 200 },
      h(View, { height: 100, background: '#card',
        onLongPress: () => lp++, longPressDelay: 25 }),
      h(View, { height: 600 }))));
  fire(app, 'pointerdown', { x: 100, y: 50, pointerType: 'touch' });
  fire(app, 'pointermove', { x: 100, y: 42, pointerType: 'touch' }); // 8px：滚动已开始但未超长按移动阈值
  await sleep(60);
  eq(lp, 0, '滚动拖拽开始取消长按');
  fire(app, 'pointerup', { x: 100, y: 42, pointerType: 'touch' });
  app.destroy();
}
{
  // 长按冒泡到祖先；移动端 contextmenu 不与长按重复
  let child = 0, parent = 0, menu = 0;
  const app = mount(() => h(Column, { onLongPress: () => parent++ },
    h(View, { width: 200, height: 100, background: '#x',
      onLongPress: () => child++, longPressDelay: 25,
      onContextMenu: () => menu++ })));
  fire(app, 'pointerdown', { x: 50, y: 50, pointerType: 'touch' });
  fire(app, 'contextmenu', { x: 50, y: 50, pointerType: 'touch' });
  await sleep(60);
  eq(child, 1, '长按触发子节点');
  eq(parent, 1, '长按冒泡到祖先');
  eq(menu, 0, '长按期间 contextmenu 被抑制不重复');
  fire(app, 'pointerup', { x: 50, y: 50, pointerType: 'touch' });
  app.destroy();
}
{
  // 内置控件不回退：Switch/Slider 在浮层里照常
  let toggled = null, slid = null;
  const app = mount(() => h(Column, null,
    h(View, { position: 'fixed', left: 0, right: 0, bottom: 0, height: 160,
        background: '#sheet', padding: 16, gap: 12 },
      h(Switch, { checked: false, onChange: v => toggled = v }),
      h(Slider, { min: 0, max: 100, value: 0, onChange: v => slid = v }))));
  const sw = findAll(app.root, 'Switch')[0];
  clickAt(app, sw.rect.x + 10, sw.rect.y + 16);
  eq(toggled, true, 'fixed 浮层里 Switch 照常切换');
  const sl = findAll(app.root, 'Slider')[0];
  fire(app, 'pointerdown', { x: sl.rect.x + sl.rect.w - 12, y: sl.rect.y + 17 });
  fire(app, 'pointerup', { x: sl.rect.x + sl.rect.w - 12, y: sl.rect.y + 17 });
  eq(slid, 100, 'fixed 浮层里 Slider 照常拖拽');
  app.destroy();
}


{
  // Mac Ctrl+点击：走 contextmenu，不误触 click
  let menu = 0, clicks = 0;
  const app = mount(() => h(Column, null,
    h(View, { width: 200, height: 100, background: '#x',
      onContextMenu: () => menu++, onClick: () => clicks++ })));
  fire(app, 'pointerdown', { x: 50, y: 50, ctrlKey: true });
  fire(app, 'contextmenu', { x: 50, y: 50 });
  fire(app, 'pointerup', { x: 50, y: 50, ctrlKey: true });
  eq(menu, 1, 'Ctrl+点击触发 onContextMenu');
  eq(clicks, 0, 'Ctrl+点击不误触 click');
  app.destroy();
}
{
  // absolute 拉伸宽的 wrap 文本按拉伸宽换行
  const app = mount(() => h(Column, null,
    h(View, { position: 'relative', height: 200 },
      h(Text, { position: 'absolute', left: 10, right: 10, top: 10, wrap: true, size: 15 },
        '这是一段足够长的文字用来验证 absolute 拉伸宽度下文本正确换行而不是溢出基准框，这是一段足够长的文字用来验证 absolute 拉伸宽度下文本正确换行'))));
  const t = findAll(app.root, 'Text')[0];
  eq(t.rect.w, 380, 'absolute Text 拉伸宽');
  ok(t._lines.length > 1, 'absolute Text 按拉伸宽换行');
  app.destroy();
}

/* ---------- v1.4.0：Navigator 页面栈 ---------- */
{
  let navRef = null;
  function Home(props) {
    navRef = useNavigation();
    const n = useSignal(0);
    return h(Column, null,
      h(Text, null, 'home ' + n.get()),
      h(Button, { onClick: () => n.set(n.get() + 1) }, 'inc'),
      h(Button, { onClick: () => props.navigation.push('detail', { id: 42 }) }, 'go'));
  }
  function Detail(props) {
    return h(Column, null, h(Text, null, 'detail ' + props.route.params.id));
  }
  const app = mount(() => h(Navigator, { initial: 'home', transition: 'none',
    screens: { home: Home, detail: Detail } }));
  ok(navRef && navRef.current().name === 'home', 'Navigator 初始页 + useNavigation');
  eq(navRef.canPop(), false, '根页 canPop=false');
  navRef.push('detail', { id: 7 });
  flushFrames();
  eq(navRef.current().name, 'detail', 'push 后当前页');
  eq(navRef.current().params.id, 7, 'push 传参');
  ok(findAll(app.root, 'Text').some(t => t.props.text === 'detail 7'), '详情页渲染参数');
  eq(navRef.pop(), true, 'pop 返回 true');
  flushFrames();
  eq(navRef.current().name, 'home', 'pop 回首页');
  eq(navRef.pop(), false, '根页 pop 返回 false 不炸');
  throws(() => navRef.push('nope'), /没有叫/, 'push 未知页报错');
  app.destroy();
}
throws(() => mount(() => h(Navigator, { screens: { home: () => h(Text, null, 'x') }, initial: 'nope' })),
  /没有叫/, 'Navigator initial 未知报错');
throws(() => mount(() => h(Navigator, { screens: {} })), /screens/, 'Navigator screens 空报错');
throws(() => mount(() => h(Navigator, { screens: { home: () => h(Text, null, 'x') }, transition: 'zoom' })),
  /slide/, 'Navigator transition 拼错报错列合法值');

/* ---------- v1.4.1：Navigator 审计修复 ---------- */
{
  // replace × 无转场（none / duration=0）不崩，被替换帧状态销毁
  for (const extra of [{ transition: 'none' }, { transition: 'slide', duration: 0 }]) {
    let navRef = null;
    function Home() {
      navRef = useNavigation();
      const n = useSignal(0);
      return h(Column, null, h(Text, null, 'home ' + n.get()),
        h(Button, { onClick: () => n.set(9) }, 'set9'));
    }
    function Detail() { return h(Text, null, 'detail'); }
    const app = mount(() => h(Navigator, { initial: 'home', ...extra,
      screens: { home: Home, detail: Detail } }));
    const btn = findAll(app.root, 'Button')[0];
    clickAt(app, btn.rect.x + 10, btn.rect.y + 10);
    ok(findAll(app.root, 'Text').some(t => t.props.text === 'home 9'), 'replace 前 home 状态=9');
    navRef.replace('detail');
    flushFrames();
    eq(navRef.current().name, 'detail', '无转场 replace 到 detail 不崩');
    eq(navRef.current().depth, 1, 'replace 不加深栈');
    eq(navRef.canPop(), false, 'replace 后仍是根页');
    navRef.replace('home');
    flushFrames();
    ok(findAll(app.root, 'Text').some(t => t.props.text === 'home 0'),
      '被 replace 的帧状态已销毁（home 计数重置）');
    // reset/pop/push 无转场同路径不崩
    navRef.push('detail'); flushFrames();
    navRef.reset('home'); flushFrames();
    eq(navRef.current().name, 'home', '无转场 reset 回 home');
    eq(navRef.current().depth, 1, 'reset 单页栈');
    app.destroy();
  }
}
{
  // replace × 有转场：转场结束后旧帧销毁（flush 足够帧推进时钟）
  let navRef = null;
  function Home() { navRef = useNavigation(); return h(Text, null, 'home'); }
  function Detail() { return h(Text, null, 'detail'); }
  const app = mount(() => h(Navigator, { initial: 'home', transition: 'slide', duration: 32,
    screens: { home: Home, detail: Detail } }));
  navRef.replace('detail');
  flushFrames(10);
  eq(navRef.current().name, 'detail', '有转场 replace 到 detail');
  app.destroy();
}
{
  // screens 动态新增：挂载后加页可 push；删未显示页后 push 报错
  const loggedIn = signal(false);
  let navRef = null;
  function Home() { navRef = useNavigation(); return h(Text, null, 'home'); }
  function Detail() { return h(Text, null, 'detail'); }
  const app = mount(() => h(Navigator, { initial: 'home', transition: 'none',
    screens: loggedIn.get() ? { home: Home, detail: Detail } : { home: Home } }));
  throws(() => navRef.push('detail'), /没有叫/, '未注册页 push 报错');
  loggedIn.set(true); flushFrames();
  navRef.push('detail'); flushFrames();
  eq(navRef.current().name, 'detail', 'screens 动态新增后可 push 新页');
  navRef.pop(); flushFrames();
  loggedIn.set(false); flushFrames();
  eq(navRef.current().name, 'home', '删未显示页不影响当前页');
  throws(() => navRef.push('detail'), /没有叫/, '删页后 push 该页报错');
  app.destroy();
}
{
  // screens 删除正在显示的页面：明确报错，不崩在 undefined 上
  const showHome = signal(true);
  function Home() { return h(Text, null, 'home'); }
  function Detail() { return h(Text, null, 'detail'); }
  const app = mount(() => h(Navigator, { initial: 'home', transition: 'none',
    screens: showHome.get() ? { home: Home, detail: Detail } : { detail: Detail } }));
  throws(() => { showHome.set(false); flushFrames(); }, /还在导航栈里/,
    '删除正在显示的页面报错说清');
  try { app.destroy(); } catch (_) {}
}
{
  // initial 挂载后变更报错指路 reset；同值重渲染不报错
  const init = signal('home');
  let navRef = null;
  function Home() { navRef = useNavigation(); return h(Text, null, 'home'); }
  function Detail() { return h(Text, null, 'detail'); }
  const app = mount(() => h(Navigator, { initial: init.get(), transition: 'none',
    screens: { home: Home, detail: Detail } }));
  init.set('home'); flushFrames();
  eq(navRef.current().name, 'home', 'initial 同值重渲染不报错');
  throws(() => { init.set('detail'); flushFrames(); }, /reset/,
    'initial 变更报错指路 reset');
  try { app.destroy(); } catch (_) {}
}

/* ---------- v1.4.0：文字选中 ---------- */
{
  const app = mount(() => h(Column, { padding: 20 },
    h(Text, { selectable: true, size: 15 }, 'hello world selectable')));
  // 桩 measureText 每字 8px：x=20 起，拖到 x=20+5*8=60 应选中 hello
  fire(app, 'pointerdown', { x: 20, y: 30 });
  fire(app, 'pointermove', { x: 60, y: 30 });
  fire(app, 'pointerup', { x: 60, y: 30 });
  eq(app.getSelectionText(), 'hello', '拖拽选字选中 hello');
  app.clearSelection();
  eq(app.getSelectionText(), '', 'clearSelection 清空');
  app.destroy();
}
{
  // 跨 Text 节点选区
  const app = mount(() => h(Column, { padding: 20, gap: 0 },
    h(Text, { selectable: true, size: 15, lineHeight: 20 }, 'first line'),
    h(Text, { selectable: true, size: 15, lineHeight: 20 }, 'second line')));
  fire(app, 'pointerdown', { x: 20, y: 30 });
  fire(app, 'pointermove', { x: 20 + 6 * 8, y: 50 });
  fire(app, 'pointerup', { x: 20 + 6 * 8, y: 50 });
  ok(app.getSelectionText().includes('first') && app.getSelectionText().includes('second'),
    '跨 Text 节点选区：' + JSON.stringify(app.getSelectionText()));
  app.destroy();
}
throws(() => mount(() => h(Text, { selectable: 'yes' }, 'x')), /布尔/, 'selectable 字符串报错');

/* ---------- v1.4.0：变高列表虚拟化 ---------- */
{
  const items = Array.from({ length: 1000 }, (_, i) => ({ id: i, lines: (i % 5) + 1 }));
  const app = mount(() => h(ScrollList, {
    items, estimatedRowHeight: 60, border: false, divider: false,
    renderItem: (item) => h(View, { height: item.lines * 20, background: '#eee' },
      h(Text, null, 'row ' + item.id))
  }), 400, 600);
  const list = findAll(app.root, 'ScrollList')[0];
  ok(list._visibleRows.length < 30, '1000 变高行只画可见行：' + list._visibleRows.length);
  ok(list._contentH > 1000 * 20, '变高列表总高估算：' + list._contentH);
  const heights = list._visibleRows.map(r => r.rect.h);
  ok(new Set(heights).size > 1, '可见行高度不一（变高生效）');
  // 滚到中部
  fire(app, 'wheel', { x: 200, y: 300, deltaY: 30000, deltaMode: 0 });
  flushFrames();
  ok(list._visibleRows.length < 30, '滚到中部仍只画可见行');
  ok(list._visibleRows[0].path.includes('/row/'), '中部可见行存在');
  app.destroy();
}
throws(() => mount(() => h(ScrollList, { items: [], rowHeight: 50, estimatedRowHeight: 60 })),
  /冲突/, 'rowHeight 与 estimatedRowHeight 冲突报错');

/* ---------- v1.4.0：绘制绑定动画快路径 ---------- */
{
  let avRef = null;
  function App() {
    const y = useAnimatedValue(0);
    avRef = y;
    return h(Column, null,
      h(View, { width: 100, height: 40, background: '#f00', offsetY: y, opacity: y }));
  }
  const app = mount(App);
  const renders0 = app.stats.renders, layouts0 = app.stats.layouts;
  avRef.set(30);
  flushFrames(5);
  eq(app.stats.renders, renders0, '绑定 AnimatedValue 变化不重展开');
  eq(app.stats.layouts, layouts0, '绑定 AnimatedValue 变化不重布局');
  ok(app.stats.paints > 0, '绑定变化仍重绘');
  app.destroy();
}
throws(() => mount(() => h(View, { offsetY: signal('x') })), /AnimatedValue/, '绑定非数值 signal 报错');

/* ---------- v1.4.0：小项 ---------- */
{
  const app = mount(() => h(Column, null,
    h(View, { height: 6, background: 'repeating-linear-gradient(to right, #e4572e 0 14px, #3a6ea5 14px 28px)' }),
    h(View, { width: 50, height: 50, background: '#abc', rotate: 15, cursor: 'grab' })));
  ok(app.root, '渐变 + rotate + cursor 挂载');
  app.destroy();
}
throws(() => mount(() => h(View, { background: 'linear-gradient(red)' })), /渐变/, '渐变色标不足报错');
{
  // 无单位 0 色标（CSS 合法写法）不能被并入颜色名
  const app = mount(() => h(View, { height: 6,
    background: 'repeating-linear-gradient(to right, #e4572e 0 14px, #3a6ea5 14px 28px)' }));
  ok(app.root, '渐变无单位 0 色标挂载');
  app.destroy();
}
throws(() => mount(() => h(View, { background: 'linear-gradient(to right, red 10, blue 20px)' })),
  /缺单位/, '渐变非零位置缺单位报错');
throws(() => mount(() => h(View, { cursor: 'hand' })), /pointer/, 'cursor 拼错报错列合法值');
throws(() => mount(() => h(View, { scale: 2, scaleX: 1 })), /冲突/, 'scale 与 scaleX 冲突报错');
{
  let clicks = 0;
  const app = mount(() => h(Column, { padding: 20 },
    h(Button, { disabled: true, onClick: () => clicks++ }, '禁用')));
  const btn = findAll(app.root, 'Button')[0];
  clickAt(app, btn.rect.x + 20, btn.rect.y + 20);
  eq(clicks, 0, 'disabled Button 不触发 click');
  app.destroy();
}
{
  // Image Blob src + onLoad（bitmap 对象走已解码路径）
  let loaded = 0;
  const bmp = { width: 10, height: 10 };
  const app = mount(() => h(UI.Image, { src: bmp, width: 50, height: 50, onLoad: () => loaded++ }));
  flushFrames();
  await Promise.resolve();
  eq(loaded, 1, 'Image bitmap src 触发 onLoad');
  app.destroy();
}


/* ---------- v1.4.2：文字宽度 LRU 缓存 ---------- */
{
  const app = mount(() => h(Column, { padding: 20 },
    h(Text, { align: 'center' }, '剪贴汪小狗邮差'),
    h(Button, null, '同步到手机')));
  const measures0 = app.stats.textMeasures, hits0 = app.stats.textCacheHits;
  ok(measures0 > 0, '首帧有实际 measureText：' + measures0);
  for (let i = 0; i < 10; i++) { app.repaint(); flushFrames(1); }
  eq(app.stats.textMeasures, measures0, '重复重绘不再新增 measureText');
  ok(app.stats.textCacheHits > hits0, '重复重绘命中文字宽度缓存：' + app.stats.textCacheHits);
  app.destroy();
}
{
  // 同一文本、不同字号是两个键，不能串宽（桩每字 8px 与字号无关，
  // 故断言缓存条目数而非宽度值）
  const app = mount(() => h(Column, null,
    h(Text, { size: 15 }, '同一句话'),
    h(Text, { size: 30 }, '同一句话')));
  const keys = [...app._textWidthCache.keys()].filter(k => k.endsWith('同一句话'));
  eq(keys.length, 2, '不同字号分别缓存：' + keys.length);
  app.destroy();
}
{
  // 缓存有上限：灌入远超上限的不同文本，条目数不超 2000
  const rows = Array.from({ length: 2600 }, (_, i) => h(Text, null, 'row-' + i));
  const app = mount(() => h(Column, null, ...rows), 400, 600);
  ok(app._textWidthCache.size <= 2000, '文字宽度缓存上限 2000：' + app._textWidthCache.size);
  app.destroy();
}

console.log(`\n${pass} 通过，${fail} 失败`);
process.exit(fail ? 1 : 0);
