// canvas-ui 回归测试：node tests/run.mjs 直接跑，无需浏览器。
// 用 canvas/document 桩挂载真实库代码，断言节点 rect 与报错行为。
import * as UI from '../canvas-ui.js';
const { createApp, h, jsx, Column, Row, View, Text, Button, Switch, Slider,
        signal, computed, effect, useSignal, transformJSX, VERSION } = UI;

/* ---------- 浏览器环境桩 ---------- */
let rafQueue = [];
globalThis.requestAnimationFrame = (fn) => { rafQueue.push(fn); return rafQueue.length; };
globalThis.cancelAnimationFrame = () => {};
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
globalThis.devicePixelRatio = 2;
const listeners = {};
globalThis.document = {
  createElement: () => ({
    style: {}, value: '', selectionStart: 0, selectionEnd: 0,
    addEventListener() {}, removeEventListener() {}, focus() {}, blur() {},
    setAttribute() {}, remove() {},
    setSelectionRange() {},
  }),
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
  return {
    width: 0, height: 0, style: {},
    getContext: () => ctx,
    getBoundingClientRect: () => ({ width: w, height: hgt, left: 0, top: 0 }),
    addEventListener() {}, removeEventListener() {},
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
eq(VERSION, '1.0.2', '版本号');
for (const n of ['createApp','render','signal','computed','effect','useSignal',
  'jsx','jsxs','h','Column','Row','View','Text','Button','Input',
  'Switch','Slider','ScrollList','Image','Spacer','transformJSX'])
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

console.log(`\n${pass} 通过，${fail} 失败`);
process.exit(fail ? 1 : 0);
