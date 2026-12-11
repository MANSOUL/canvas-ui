/* ================================================================
 * canvas-ui.js  v1.4.1
 * 一个把整个应用界面画在 <canvas> 上的小 UI 库，零依赖、单文件。
 *
 * 用法（ES module + JSX，配合 esbuild/vite 的 automatic runtime）：
 *   import { createApp, useSignal, Column, Text, Button } from './canvas-ui.js'
 *   function App() {
 *     const count = useSignal(0)
 *     return (
 *       <Column padding={20} gap={12}>
 *         <Text size={22} weight={700}>计数 {count.get()}</Text>
 *         <Button onClick={() => count.set(c => c + 1)}>+1</Button>
 *       </Column>
 *     )
 *   }
 *   createApp(document.querySelector('#app'), App)
 *
 * 不用 JSX 也可以手写 h() / jsx()；浏览器里没构建工具时，
 * 可以用 transformJSX(source) 把 JSX 源码转成 jsx() 调用再执行。
 *
 * 数值 props（width/height/padding/margin/gap/flex/size 等）传数字（CSS 像素）；
 * 纯数字字符串如 height="100" 会自动转换，带单位/百分比的字符串会报错。
 * 未知/拼错的 prop、负数尺寸、枚举拼错、checked="false" 这类布尔字符串
 * 也都会当场抛中文错误，不静默忽略。margin 与 flexShrink 是真实现的。
 *
 * 滚动两种：ScrollList 是等高行虚拟列表（只画可见行）；
 * ScrollView 是通用纵向滚动容器，任意子节点按 Column 语义排版、
 * 内容超高时可滚（子节点全量布局/绘制，不做虚拟化）。
 *
 * 动画：useFrame(cb) 每帧回调、useAnimatedValue(initial) 带 animateTo
 * 的数值 signal，offsetX/offsetY 是不参与布局的绘制偏移（命中跟随）。
 *
 * 浮层：position="absolute" 脱离布局流、相对最近的定位祖先（relative/
 * absolute/fixed）或根节点定位，top/right/bottom/left 定边、zIndex 在
 * 同父兄弟间排序；position="fixed" 相对根节点、不随滚动、逃逸祖先
 * clip，是遮罩/菜单/Toast 的挂法。容器 clip 把子节点裁到圆角矩形。
 * 手势：onPointerDown/Up/Move/Cancel、onLongPress（库判定，移动/松手/
 * 滚动取消）、onContextMenu（右键，阻止浏览器菜单）。
 *
 * v1.4.2：文字宽度 LRU 缓存（font+文本为键，上限 2000 条）——
 * 动画帧/滚动重绘不再每帧重复 measureText 同一批文字。
 * v1.4.1：Navigator 修复——replace 在无转场时崩溃、screens 动态
 * 增删后控制器仍用旧表、initial 挂载后变更静默忽略（现报错指路 reset）。
 * v1.4.0：Navigator 页面栈+转场、Text selectable 选字复制、
 * ScrollList 变高行虚拟化（estimatedRowHeight）、offset/opacity/
 * rotate/scale 可直接绑 AnimatedValue 走绘制快路径（不重展开/布局），
 * 另有渐变背景、cursor、Image onLoad/onError、Button disabled。
 *
 * 已知代价（和 Flutter Web 同类）：没有无障碍语义树、SEO 不友好；
 * 文本输入靠一个隐藏的 <input> 承接 IME。
 * ================================================================ */
const CanvasUI = (() => {
'use strict';

const VERSION = '1.4.2';
const FONT = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

/* ---------------- signals：细粒度响应式 ---------------- */
let activeEffect = null;

function signal(initial) {
  let value = initial;
  const subs = new Set();
  return {
    get() {
      if (activeEffect) { subs.add(activeEffect); activeEffect.deps.add(subs); }
      return value;
    },
    peek() { return value; },
    set(next) {
      const v = typeof next === 'function' ? next(value) : next;
      if (Object.is(v, value)) return;
      value = v;
      [...subs].forEach(fn => fn());
    },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); }
  };
}

function effect(fn) {
  const run = () => {
    run.deps.forEach(s => s.delete(run));
    run.deps.clear();
    const prev = activeEffect;
    activeEffect = run;
    try { fn(); } finally { activeEffect = prev; }
  };
  run.deps = new Set();
  run();
  const dispose = () => { run.deps.forEach(s => s.delete(run)); run.deps.clear(); };
  dispose.run = run;
  return dispose;
}

function computed(fn) {
  const s = signal(undefined);
  effect(() => s.set(fn()));
  return { get: () => s.get(), peek: () => s.peek() };
}

/* ---------------- JSX 运行时 ----------------
 * automatic runtime 风格：<Text size={20}>hi</Text>
 *   => jsx(Text, { size: 20, children: 'hi' })
 * 也支持手写 h(Text, { size: 20 }, 'hi')。
 */
const Fragment = Symbol('CanvasUI.Fragment');

function jsx(type, props, key) {
  props = props || {};
  const { children, ...rest } = props;
  return {
    type,
    props: rest,
    children: children === undefined ? [] : children,
    key: key !== undefined ? key : props.key
  };
}
const jsxs = jsx;
function h(type, props, ...children) {
  return jsx(type, { ...(props || {}), children: children.length <= 1 ? children[0] : children });
}
const createElement = h;

/* 内置组件：本身是函数（可直接调用），带 _builtin 标记供展开器识别 */
function builtin(name) {
  const fn = (props) => jsx(name, props || {});
  fn._builtin = name;
  Object.defineProperty(fn, 'name', { value: name });
  return fn;
}
const Column = builtin('Column');
const Row = builtin('Row');
const View = builtin('View');
const Text = builtin('Text');
const Button = builtin('Button');
const Input = builtin('Input');
const Switch = builtin('Switch');
const Slider = builtin('Slider');
const ScrollList = builtin('ScrollList');
const ScrollView = builtin('ScrollView');
const Image = builtin('Image');
const Spacer = builtin('Spacer');
const Paw = builtin('Paw');
const Navigator = builtin('Navigator');
const BUILTINS = { Column, Row, View, Text, Button, Input, Switch, Slider, ScrollList, ScrollView, Image, Spacer, Paw, Navigator };
const LOWERCASE_ALIASES = {};
Object.keys(BUILTINS).forEach(k => { LOWERCASE_ALIASES[k.toLowerCase()] = k; });

/* ---------------- hooks（组件内状态） ---------------- */
let hookCtx = null;
function useSignal(initial) {
  if (!hookCtx) throw new Error('useSignal 只能在组件函数里调用');
  const i = hookCtx.index++;
  if (!hookCtx.slots[i]) {
    hookCtx.slots[i] = signal(typeof initial === 'function' ? initial() : initial);
  }
  return hookCtx.slots[i];
}
function useApp() {
  if (!hookCtx) throw new Error('useApp 只能在组件函数里调用');
  return hookCtx.app;
}
/* useNavigation()：拿到最近的 <Navigator> 的导航控制器
 * { push(name, params), pop(), replace(name, params), reset(name, params),
 *   canPop(), current() }。页面组件也会收到 navigation / route props。 */
function useNavigation() {
  if (!hookCtx) throw new Error('useNavigation 只能在组件函数里调用');
  const nav = hookCtx.app._navStack && hookCtx.app._navStack[hookCtx.app._navStack.length - 1];
  if (!nav) throw new Error('useNavigation 用错了：当前组件不在 <Navigator> 的页面里，'
    + '没有导航栈可用。请把页面放进 <Navigator screens={{...}}>，或在页面组件里用 props.navigation。');
  return nav;
}

/* ---------------- 动画：帧回调 + 数值补间 ----------------
 * useFrame(cb)：组件存活期间每帧调用 cb(dtMs, nowMs)，适合连续动画
 * （呼吸、跑动、Zzz 上浮这类没有终点的）。组件从树上消失后自动注销：
 * 每轮 render 给回调打代次标记，render 结束后清掉没被刷新的。
 * useAnimatedValue(initial)：一个数值 signal，多了 animateTo/stop。
 *   const y = useAnimatedValue(0)
 *   y.animateTo(-24, { duration: 320, easing: 'easeOut', onDone })
 * 补间由 app 的帧循环驱动；系统开了「减少动态效果」时直接跳到终点。
 * 注意：动画值变化走 signal -> 整棵组件树重新展开+布局。原型规模没
 * 问题，几千节点的树每帧全量重排会贵——这是已知代价，不是免费午餐。 */
const EASINGS = {
  linear: t => t,
  easeOut: t => 1 - Math.pow(1 - t, 3),
  easeIn: t => t * t * t,
  easeInOut: t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2,
  /* 轻微过冲，适合庆祝弹跳 */
  spring: t => { const c = 1.70158; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); },
};
function prefersReducedMotion() {
  try {
    return typeof matchMedia === 'function'
      && matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch (_) { return false; }
}
function useFrame(cb) {
  if (!hookCtx) throw new Error('useFrame 只能在组件函数里调用');
  if (typeof cb !== 'function') throw new Error('useFrame 传错了：收到 '
    + describeValue(cb) + '，只接受函数 (dtMs, nowMs) => {}。');
  const app = hookCtx.app;
  const id = hookCtx.key + '#' + (hookCtx.index++);
  app._frameCbs.set(id, { cb, gen: app._renderGen });
}
function useAnimatedValue(initial) {
  if (!hookCtx) throw new Error('useAnimatedValue 只能在组件函数里调用');
  const i = hookCtx.index++;
  const app = hookCtx.app;
  if (!hookCtx.slots[i]) {
    const sig = signal(Number(initial) || 0);
    const av = {
      get: () => sig.get(),
      peek: () => sig.peek(),
      set: v => { av.stop(); sig.set(Number(v) || 0); },
      subscribe: fn => sig.subscribe(fn),
      _tween: null,
      animateTo(target, opts) {
        opts = opts || {};
        for (const k of Object.keys(opts)) {
          if (!['duration', 'easing', 'onDone'].includes(k)) {
            throw new Error('animateTo 传错了：未知 option ' + k
              + '，只接受 duration / easing / onDone。');
          }
        }
        const duration = opts.duration === undefined ? 300 : Number(opts.duration);
        if (!Number.isFinite(duration) || duration < 0) {
          throw new Error('animateTo 传错了：duration 收到 ' + describeValue(opts.duration)
            + '，请传非负毫秒数，如 { duration: 320 }。');
        }
        const easingName = opts.easing === undefined ? 'easeOut' : opts.easing;
        const easing = typeof easingName === 'function' ? easingName : EASINGS[easingName];
        if (!easing) {
          throw new Error('animateTo 传错了：easing 收到 ' + describeValue(easingName)
            + '，合法值：' + Object.keys(EASINGS).join(' / ') + '，或传自定义函数。');
        }
        const to = Number(target);
        if (!Number.isFinite(to)) {
          throw new Error('animateTo 传错了：目标值收到 ' + describeValue(target)
            + '，请传数字。');
        }
        av.stop();
        if (duration === 0 || prefersReducedMotion()) {
          sig.set(to);
          if (opts.onDone) opts.onDone();
          return av;
        }
        av._tween = { from: sig.peek(), to, start: performance.now(),
                      duration, easing, onDone: opts.onDone, sig, av };
        app._tweens.add(av._tween);
        app.repaint();
        return av;
      },
      stop() {
        if (av._tween) { app._tweens.delete(av._tween); av._tween = null; }
      },
      get animating() { return !!av._tween; },
    };
    hookCtx.slots[i] = av;
  }
  return hookCtx.slots[i];
}

/* ---------------- 迷你 JSX 转译器 ----------------
 * 把 JSX 转成 jsx() 调用。支持：元素/自闭合/Fragment、字符串与
 * {表达式} 属性、展开属性、文本/表达式/嵌套子节点、条件渲染与
 * 数组 map（就是普通 JS 表达式）。不支持 TypeScript 语法；
 * 正则字面量里不要出现 < 和引号。
 * 出错时抛 Error，带 .line（源码行号）。
 */
function transformJSX(source) {
  source = String(source);
  let i = 0, line = 1;
  const n = source.length;

  function fail(msg, atLine) {
    const e = new Error(msg);
    e.line = atLine || line;
    throw e;
  }
  function advance(count) {
    for (let k = 0; k < (count || 1) && i < n; k++) {
      if (source[i] === '\n') line++;
      i++;
    }
  }
  function readQuoted(quote) {
    let out = source[i]; advance();
    while (i < n) {
      const ch = source[i]; out += ch; advance();
      if (ch === '\\') { if (i < n) { out += source[i]; advance(); } }
      else if (ch === quote) break;
      else if (ch === '\n' && quote !== '`') fail('字符串没有闭合');
    }
    return out;
  }
  function readTemplate() {
    let out = '`'; advance();
    while (i < n) {
      const ch = source[i];
      if (ch === '\\') { out += ch; advance(); if (i < n) { out += source[i]; advance(); } continue; }
      if (ch === '`') { out += ch; advance(); return out; }
      if (ch === '$' && source[i + 1] === '{') {
        out += '${'; advance(2);
        out += transformCode(true);
        if (source[i] !== '}') fail('模板字符串的 ${} 没有闭合');
        out += '}'; advance();
        continue;
      }
      out += ch; advance();
    }
    fail('模板字符串没有闭合');
  }
  function readComment() {
    if (source[i + 1] === '/') {
      let out = '';
      while (i < n && source[i] !== '\n') { out += source[i]; advance(); }
      return out;
    }
    let out = '/*'; advance(2);
    while (i < n && !(source[i] === '*' && source[i + 1] === '/')) { out += source[i]; advance(); }
    if (i >= n) fail('注释没有闭合');
    out += '*/'; advance(2);
    return out;
  }

  const EXPR_START = new Set([null, '(', '=', ',', ':', '[', '{', ';', '?', '!', '&', '|', '>', '}', '=>', '&&', '||', '??', '...', 'return', 'typeof', 'case', 'do', 'else', 'yield', 'await']);
  const KEYWORDS_EXPR = new Set(['return', 'typeof', 'case', 'do', 'else', 'yield', 'await', 'new', 'in', 'of', 'instanceof', 'void', 'delete']);

  /* 扫描普通 JS 代码；endBrace=true 时停在未匹配的 } 前（不消费） */
  function transformCode(endBrace) {
    let out = '', depth = 0, last = null;
    while (i < n) {
      const ch = source[i];
      if (endBrace && ch === '}' && depth === 0) return out;
      if (/\s/.test(ch)) { out += ch; advance(); continue; }
      if (ch === '"' || ch === "'") { out += readQuoted(ch); last = 'value'; continue; }
      if (ch === '`') { out += readTemplate(); last = 'value'; continue; }
      if (ch === '/' && (source[i + 1] === '/' || source[i + 1] === '*')) { out += readComment(); continue; }
      if (ch === '<' && EXPR_START.has(last) && /[A-Za-z_$>]/.test(source[i + 1] || '')) {
        out += parseElement();
        last = 'value';
        continue;
      }
      if (/[A-Za-z_$]/.test(ch)) {
        let word = '';
        while (i < n && /[\w$]/.test(source[i])) { word += source[i]; advance(); }
        out += word;
        last = KEYWORDS_EXPR.has(word) ? word : 'value';
        continue;
      }
      if (/[0-9]/.test(ch)) {
        let num = '';
        while (i < n && /[\w.]/.test(source[i])) { num += source[i]; advance(); }
        out += num; last = 'value'; continue;
      }
      const three = source.substr(i, 3), two = source.substr(i, 2);
      if (three === '...' || three === '===' || three === '!==') { out += three; advance(3); last = three; continue; }
      if (['=>', '&&', '||', '??', '==', '!=', '<=', '>=', '?.', '++', '--', '+=', '-=', '*=', '/='].includes(two)) {
        out += two; advance(2); last = (two === '++' || two === '--') ? 'value' : two; continue;
      }
      if (ch === '{') depth++;
      if (ch === '}') depth--;
      out += ch; advance();
      last = (ch === ')' || ch === ']') ? 'value' : ch;
    }
    if (endBrace) fail('表达式的 } 没有闭合');
    return out;
  }

  function skipSpace() { while (i < n && /\s/.test(source[i])) advance(); }
  function readName(re) {
    let s = '';
    while (i < n && re.test(source[i])) { s += source[i]; advance(); }
    return s;
  }

  function parseChildren(tag, startLine) {
    const children = [];
    while (i < n) {
      if (source[i] === '<' && source[i + 1] === '/') {
        advance(2);
        if (tag === null) {
          if (source[i] !== '>') fail('Fragment 应该用 </> 闭合');
          advance();
          return children;
        }
        const close = readName(/[\w$.]/);
        skipSpace();
        if (source[i] !== '>') fail('闭合标签 </' + close + ' 没有写完');
        advance();
        if (close !== tag) fail('标签不匹配：<' + tag + '> 却用 </' + close + '> 闭合', startLine);
        return children;
      }
      if (source[i] === '<') { children.push(parseElement()); continue; }
      if (source[i] === '{') {
        advance();
        const expr = transformCode(true).trim();
        if (source[i] !== '}') fail('子节点表达式的 } 没有闭合');
        advance();
        const stripped = expr.replace(/\/\*[\s\S]*?\*\//g, '').trim();
        if (stripped) children.push('(' + expr + ')');
        continue;
      }
      let text = '';
      while (i < n && source[i] !== '<' && source[i] !== '{') { text += source[i]; advance(); }
      let cleaned = text.replace(/\s+/g, ' ');
      if (/^\s*\n/.test(text)) cleaned = cleaned.replace(/^ /, '');
      if (/\n\s*$/.test(text)) cleaned = cleaned.replace(/ $/, '');
      if (cleaned) children.push(JSON.stringify(cleaned));
    }
    fail(tag ? ('<' + tag + '> 没有闭合标签') : 'Fragment <> 没有闭合', startLine);
  }

  function parseElement() {
    const startLine = line;
    advance(); // <
    if (source[i] === '>') {
      advance();
      const kids = parseChildren(null, startLine);
      return finish('jsx(Fragment, { children: ' + childCode(kids) + ' })', startLine);
    }
    const tag = readName(/[\w$.]/);
    if (!tag) fail('标签名写错了', startLine);
    const props = [];
    while (true) {
      skipSpace();
      if (i >= n) fail('<' + tag + '> 没有写完', startLine);
      if (source[i] === '/' && source[i + 1] === '>') {
        advance(2);
        return finish('jsx(' + tag + ', { ' + props.join(', ') + ' })', startLine);
      }
      if (source[i] === '>') { advance(); break; }
      if (source[i] === '{') {
        advance();
        const expr = transformCode(true).trim();
        if (source[i] !== '}') fail('展开属性的 } 没有闭合');
        advance();
        if (!expr.startsWith('...')) fail('属性位置的 { } 里要写 {...对象}');
        props.push(expr);
        continue;
      }
      const name = readName(/[\w$-]/);
      if (!name) fail('<' + tag + '> 的属性名写错了，附近是「' + source.substr(i, 12) + '」');
      skipSpace();
      if (source[i] === '=') {
        advance(); skipSpace();
        const q = source[i];
        if (q === '"' || q === "'") {
          advance();
          let val = '';
          while (i < n && source[i] !== q) { val += source[i]; advance(); }
          if (i >= n) fail('属性 ' + name + ' 的字符串没有闭合', startLine);
          advance();
          props.push(JSON.stringify(name) + ': ' + JSON.stringify(val));
        } else if (q === '{') {
          advance();
          const expr = transformCode(true).trim();
          if (source[i] !== '}') fail('属性 ' + name + ' 的 } 没有闭合');
          advance();
          props.push(JSON.stringify(name) + ': (' + expr + ')');
        } else {
          fail('属性 ' + name + ' 的值要用引号或 {表达式}');
        }
      } else {
        props.push(JSON.stringify(name) + ': true');
      }
    }
    const kids = parseChildren(tag, startLine);
    const all = props.slice();
    if (kids.length) all.push('children: ' + childCode(kids));
    return finish('jsx(' + tag + ', { ' + all.join(', ') + ' })', startLine);
  }
  function childCode(kids) {
    return kids.length === 1 ? kids[0] : '[' + kids.join(', ') + ']';
  }
  function finish(code, startLine) {
    /* 补回被 JSX 吃掉的换行，让运行时报错行号大致对得上源码 */
    return code + '\n'.repeat(Math.max(0, line - startLine));
  }

  return transformCode(false);
}

/* ---------------- 主题色板（props 里可用 token 名） ---------------- */
const LIGHT = { bg:'#fff7ec', card:'#ffffff', ink:'#3d2c22', sub:'#9a7c66', faint:'#c9ae94',
  accent:'#ff7a45', accent2:'#ffb25e', accentInk:'#ffffff', line:'#f0ddc6',
  rowHover:'#fff3e2', doneInk:'#b89b80', track:'#ecd9c0', chip:'#fdeeda', shadow:'rgba(150,90,40,0.16)' };
const DARK = { bg:'#241a14', card:'#32241b', ink:'#f7e8d8', sub:'#c4a487', faint:'#7d6350',
  accent:'#ff8a54', accent2:'#ffb25e', accentInk:'#2e1a0e', line:'#4a3628',
  rowHover:'#3d2b20', doneInk:'#8a715c', track:'#4a3628', chip:'#3d2b20', shadow:'rgba(0,0,0,0.35)' };
function hexRgb(hx) { return [parseInt(hx.slice(1,3),16), parseInt(hx.slice(3,5),16), parseInt(hx.slice(5,7),16)]; }
function mixColor(a, b, t) {
  if (!a || !b || a[0] !== '#' || b[0] !== '#') return t < .5 ? a : b;
  const A = hexRgb(a), B = hexRgb(b);
  return 'rgb(' + A.map((v, k) => Math.round(v + (B[k] - v) * t)).join(',') + ')';
}

/* ---------------- 节点展开：组件函数 -> 内置节点树 ---------------- */
function isSignal(v) { return v && typeof v === 'object' && typeof v.get === 'function' && typeof v.set === 'function'; }
function resolveValue(v) {
  if (isSignal(v)) return v.get();
  return v;
}
/* ---------------- props 校验与归一 ----------------
 * 原则：传错了就当场抛中文错误，指出哪个组件、哪个 prop、收到什么、
 * 正确写法；绝不静默忽略或按别的样子渲染。v1.0.1 修了数值字符串，
 * v1.0.2 修未知/拼错 prop、负数尺寸、枚举拼错、布尔字符串，
 * margin 与 flexShrink 从「校验了但不生效」改成真实现（见布局层）。
 *
 * 约定：
 * - undefined / null / false 对非布尔 prop 视为「不传」，所以条件写法
 *   background={ok && 'chip'} 可用；布尔 prop 的 false 是真值，
 *   checked={false} 就是关。Input/Slider 的 value={false} 例外，会报错。
 * - 数值 prop 传数字（CSS 像素）；纯数字字符串 height="100" 自动转换
 *   （无歧义），带单位/百分比的字符串报错。布尔字符串 checked="false"
 *   不转换、直接报错："false" 在 JS 里是 truthy，转不转都有歧义，
 *   请写 checked={false}。
 * - margin 可以为负（和 CSS 一样把节点往外拉、与邻居重叠）；
 *   尺寸/间距类不许负数；Slider 的 min/max/value 可以为负；
 *   opacity 超出 0~1 不报错，绘制时钳制到 0~1。
 * - style 只接受对象，里面的键和直接写的 prop 同等校验；
 *   style 与直接 prop 同名且值不同会报错（别名同理，如 width 与 w）。
 */
const MARGIN_PROPS = ['margin', 'marginX', 'marginY', 'marginHorizontal', 'marginVertical',
  'marginTop', 'marginRight', 'marginBottom', 'marginLeft'];
const PADDING_PROPS = ['padding', 'paddingX', 'paddingY', 'paddingHorizontal', 'paddingVertical',
  'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'];
const COMMON_PROPS = ['key', 'children', 'style',
  'width', 'height', 'w', 'h', 'minWidth', 'maxWidth', 'minHeight', 'maxHeight',
  'flex', 'flexGrow', 'flexShrink', 'alignSelf', ...MARGIN_PROPS,
  'opacity', 'offsetX', 'offsetY', 'rotate', 'scale', 'scaleX', 'scaleY', 'cursor',
  /* 浮层定位（v1.3.0）：position 定模式，top/right/bottom/left 只在
   * absolute/fixed 合法，zIndex 只在同父兄弟间排序 */
  'position', 'top', 'right', 'bottom', 'left', 'zIndex',
  /* 手势事件（v1.3.0） */
  'onClick', 'onPointerDown', 'onPointerUp', 'onPointerMove', 'onPointerCancel',
  'onLongPress', 'longPressDelay', 'onContextMenu'];
const CONTAINER_PROPS = [...PADDING_PROPS, 'gap', 'align', 'alignItems', 'justify',
  'justifyContent', 'background', 'bg', 'radius', 'border', 'borderWidth', 'shadow',
  /* clip：子节点绘制+命中裁到容器圆角矩形（v1.3.0） */
  'clip'];
const COMPONENT_PROPS = {
  Column: [...COMMON_PROPS, ...CONTAINER_PROPS],
  Row: [...COMMON_PROPS, ...CONTAINER_PROPS],
  View: [...COMMON_PROPS, ...CONTAINER_PROPS],
  Text: [...COMMON_PROPS, 'size', 'weight', 'color', 'align', 'wrap', 'lineHeight', 'mono', 'strike', 'text', 'selectable'],
  Button: [...COMMON_PROPS, 'text', 'label', 'variant', 'size', 'padX', 'color', 'background', 'bg', 'radius', 'disabled'],
  Input: [...COMMON_PROPS, 'value', 'placeholder', 'label', 'onInput', 'onChange', 'onSubmit', 'onEnter',
    'shake', 'size', 'padX', 'color', 'background', 'bg', 'radius'],
  Switch: [...COMMON_PROPS, 'checked', 'onChange'],
  Slider: [...COMMON_PROPS, 'min', 'max', 'value', 'step', 'round', 'onChange'],
  ScrollList: [...COMMON_PROPS, 'items', 'renderItem', 'rowHeight', 'estimatedRowHeight', 'resetScroll',
    'background', 'bg', 'radius', 'border', 'borderWidth', 'divider', 'scrollbar',
    'scrollTop', 'onScroll'],
  /* ScrollView：通用纵向滚动容器。子节点按 Column 语义排（padding/gap/align/
   * justify 都可用，justify 只在内容比容器矮时有空余可分配）；scrollTop 受控、
   * onScroll 回调、resetScroll 变化时回顶、scrollbar={false} 隐藏滚动条。 */
  /* ScrollView 本来就把子节点裁在视口内，clip 在这里没有意义，
   * 不收这个 prop（传了报错并说明），免得 clip={false} 误导以为不裁 */
  ScrollView: [...COMMON_PROPS, ...CONTAINER_PROPS.filter(k => k !== 'clip'),
    'scrollTop', 'onScroll', 'resetScroll', 'scrollbar'],
  Image: [...COMMON_PROPS, 'src', 'fit', 'radius', 'background', 'bg', 'onLoad', 'onError'],
  Spacer: [...COMMON_PROPS],
  Paw: [...COMMON_PROPS, 'size'],
  /* Navigator：页面栈。screens 是 { 名字: 页面组件函数 }，initial 是
   * 初始页名；transition slide|fade|none；hash=true 时与 location.hash
   * 同步（浏览器返回键可 pop）；keepAlive 默认 true（栈内页面状态/
   * 滚动位置保活，离屏页不展开不绘制）。 */
  Navigator: [...COMMON_PROPS, 'screens', 'initial', 'transition', 'duration', 'hash', 'keepAlive',
    'background', 'bg', 'radius', 'clip'],
  Fragment: ['key', 'children']
};
const NUMERIC_PROPS = new Set([
  'width', 'height', 'w', 'h', 'minWidth', 'maxWidth', 'minHeight', 'maxHeight',
  'gap', 'flex', 'flexGrow', 'flexShrink', 'size', 'lineHeight', 'radius',
  'borderWidth', 'padX', 'rowHeight', 'estimatedRowHeight', 'opacity', 'offsetX', 'offsetY', 'rotate', 'scale', 'scaleX', 'scaleY', 'min', 'max', 'step', 'shake', 'scrollTop', 'duration',
  'top', 'right', 'bottom', 'left', 'zIndex', 'longPressDelay',
  ...PADDING_PROPS.slice(1), ...MARGIN_PROPS.slice(1)
]);
/* 不许负数的数值 prop（margin 全家、Slider 的 min/max/value、shake、opacity 不在此列） */
const NON_NEGATIVE_PROPS = new Set([
  'width', 'height', 'w', 'h', 'minWidth', 'maxWidth', 'minHeight', 'maxHeight',
  'gap', 'flex', 'flexGrow', 'flexShrink', 'radius', 'borderWidth', 'padX',
  ...PADDING_PROPS.slice(1)
]);
/* 必须大于 0 的数值 prop */
const POSITIVE_PROPS = new Set(['size', 'lineHeight', 'rowHeight', 'estimatedRowHeight', 'step', 'longPressDelay']);
const BOOLEAN_PROPS = new Set(['checked', 'wrap', 'mono', 'strike', 'shadow', 'divider', 'round', 'scrollbar', 'clip', 'selectable', 'disabled', 'hash', 'keepAlive']);
const HANDLER_PROPS = new Set(['onClick', 'onPointerDown', 'onPointerUp', 'onPointerMove',
  'onPointerCancel', 'onLongPress', 'onContextMenu', 'onChange', 'onInput',
  'onSubmit', 'onEnter', 'renderItem', 'onScroll', 'onLoad', 'onError']);
const COLOR_PROPS = new Set(['background', 'bg', 'color']);
const NUMERIC_EXAMPLES = { opacity: '0.5', flex: '1', flexGrow: '1', flexShrink: '1',
  size: '16', weight: '700', lineHeight: '24', radius: '12', gap: '12',
  min: '0', max: '100', step: '1', value: '50', rowHeight: '52', padX: '20', shake: '1', scrollTop: '0',
  top: '0', right: '0', bottom: '0', left: '0', zIndex: '10', longPressDelay: '500' };
function describeValue(v) {
  if (typeof v === 'string') return JSON.stringify(v);
  if (v !== null && typeof v === 'object') return Array.isArray(v) ? '一个数组' : '一个对象';
  return String(v) + '（' + typeof v + '）';
}
function editDistance(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}
function suggestName(name, candidates) {
  const lower = String(name).toLowerCase();
  let best = null, bestScore = Infinity;
  for (const c of candidates) {
    const score = editDistance(lower, c.toLowerCase());
    if (score < bestScore) { bestScore = score; best = c; }
  }
  return (bestScore <= 2 || (bestScore <= 3 && lower.length >= 7)) ? best : null;
}
const PROP_HINTS = {
  direction: '这个库没有 direction：Column/View 纵向排子节点，Row 横向排；想横向排请嵌一个 <Row>，或直接拿 Row 当盒子用。',
  flexDirection: '这个库没有 flexDirection：Column/View 纵向排子节点，Row 横向排；想横向排请嵌一个 <Row>，或直接拿 Row 当盒子用。',
  className: 'canvas 里没有 CSS 类，请用 background / color / padding 等 props 直接写样式。',
  class: 'canvas 里没有 CSS 类，请用 background / color / padding 等 props 直接写样式。',
  id: 'canvas 里没有 DOM id，节点靠组件树位置标识，不需要 id。',
  ref: '不支持 ref；要操作应用本身用 useApp()，要响应点击用 onClick。',
  flexWrap: '不支持 flex-wrap 换行布局；请手动拆成多个 Row/Column。',
  href: 'canvas 节点不是链接；跳转请在 onClick 里处理。',
  pointerEvents: '不支持 pointerEvents：节点 rect 内都会挡住下层命中（遮罩正是靠这个）。想让浮层不挡点击，请缩小它的 rect，或把 onClick 挂在遮罩上处理。',
  onDoubleClick: '没有双击事件；需要的话在 onClick 里自己记两次点击的时间间隔。',
  onMouseDown: '没有 onMouseDown，请用 onPointerDown（鼠标/触摸/笔统一，事件里有 pointerType 和 button）。',
  onMouseUp: '没有 onMouseUp，请用 onPointerUp。',
  onMouseMove: '没有 onMouseMove，请用 onPointerMove。',
  onTouchStart: '没有 onTouchStart，请用 onPointerDown（事件里有 pointerType）。',
  onTouchEnd: '没有 onTouchEnd，请用 onPointerUp。',
  onKeyDown: '没有键盘事件 prop；文本输入用 Input 的 onInput/onSubmit。',
  onFocus: '没有 onFocus/onBlur；输入框状态用 Input 的 value/onInput 跟踪。',
  onBlur: '没有 onFocus/onBlur；输入框状态用 Input 的 value/onInput 跟踪。',
  horizontal: '横向滚动暂不支持：ScrollView / ScrollList 都只做纵向滚动。横向内容请用 Row 排版，或把内容拆小。',
  overflow: '没有 overflow prop：想把子节点裁到容器圆角内用 clip（布尔）；想让超高内容可滚请用 <ScrollView> 包住（纵向滚动），等高长列表用 <ScrollList>。',
  overflowY: '没有 overflowY prop：裁剪子节点用 clip（布尔），纵向滚动用 <ScrollView>，等高长列表用 <ScrollList>。',
  overflowX: '没有 overflowX prop，横向滚动暂不支持；裁剪子节点用 clip（布尔），纵向滚动用 <ScrollView> / <ScrollList>。',
  scrollLeft: '没有 scrollLeft，横向滚动暂不支持；纵向位置用 ScrollView 的 scrollTop。',
  onScrollEnd: '没有 onScrollEnd；滚动位置变化用 onScroll(scrollTop) 监听。',
  userSelect: '没有 userSelect：文字可选是 <Text selectable>（拖拽选区、Ctrl/Cmd+C 复制）。',
  transform: '没有 transform 字符串：绘制变换用 offsetX/offsetY（平移）、rotate（度）、scale/scaleX/scaleY（缩放），都可绑 AnimatedValue。',
  transition: 'transition 是 <Navigator> 的转场 prop（slide|fade|none）；普通节点动画用 useAnimatedValue + offset/opacity 绑定。'
};
function unknownPropError(component, name, fromStyle) {
  let msg = '未知 prop：<' + component + '>' + (fromStyle ? ' 的 style 里有 ' : ' 的 ')
    + name + '，这个 prop 不存在，传了也不会生效，所以直接报错。';
  if (component === 'ScrollView' && (name === 'direction' || name === 'flexDirection')) {
    msg += 'ScrollView 只做纵向滚动、子节点纵向排，没有 direction；'
      + '想在某一行横向排请在里面嵌 <Row>，横向滚动暂不支持。';
  } else if (name === 'clip' && (component === 'ScrollView' || component === 'ScrollList')) {
    msg += component + ' 本来就把子节点裁在视口内（圆角按圆角裁），不需要也不接受 clip；'
      + 'clip 是给 Column/Row/View 把子节点裁到圆角矩形用的。';
  } else if (name === 'clip') {
    msg += 'clip 只在容器 Column/Row/View 上有意义（裁子节点）；'
      + component + ' 没有子节点可裁。想裁自己的圆角，Image/Button/Input 用 radius 本来就裁。';
  } else if (name === 'wrap' && ['Column', 'Row', 'View', 'ScrollView'].includes(component)) {
    msg += PROP_HINTS.flexWrap;
  } else if (name === 'padding' && (component === 'Button' || component === 'Input')) {
    msg += component + ' 的横向内边距用 padX，纵向尺寸用 height。';
  } else if (PROP_HINTS[name]) {
    msg += PROP_HINTS[name];
  } else {
    const owners = Object.keys(COMPONENT_PROPS)
      .filter(c => c !== component && COMPONENT_PROPS[c].includes(name));
    if (owners.length) {
      msg += name + ' 是 ' + owners.join(' / ') + ' 的 prop，<' + component + '> 不支持。';
    } else {
      const suggestion = suggestName(name, COMPONENT_PROPS[component] || COMMON_PROPS);
      if (suggestion) msg += '是不是想写 ' + suggestion + '？';
    }
  }
  return new Error(msg);
}
function numericProp(component, name, value) {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const num = Number(value);
    if (Number.isFinite(num)) return num;
  }
  const ex = NUMERIC_EXAMPLES[name] || '100';
  let msg = '数值 prop 传错了：<' + component + '> 的 ' + name + ' 收到 ' + describeValue(value)
    + '，这里只接受数字。请写 ' + name + '={' + ex + '}；纯数字字符串 ' + name + '="' + ex
    + '" 会自动转换，但带单位或百分比的字符串（如 "100%"、"100px"）不支持。';
  if (name === 'width' || name === 'height' || name === 'w' || name === 'h') {
    msg += '想占满父元素不要写百分比：交叉轴默认 stretch 占满，主轴用 flex={1} 占剩余空间。';
  }
  throw new Error(msg);
}
function rangeCheck(component, name, value) {
  if (POSITIVE_PROPS.has(name) && value <= 0) {
    throw new Error('数值 prop 必须大于 0：<' + component + '> 的 ' + name + ' 收到 ' + value
      + '。' + name + ' 是尺寸/步长，写 0 或负数画不出来；不想设置就别传这个 prop。');
  }
  if (NON_NEGATIVE_PROPS.has(name) && value < 0) {
    let extra = '尺寸和间距最小是 0；想把节点往外拉或与邻居重叠，请用可以为负的 margin。';
    if (name === 'gap') extra = 'gap 最小是 0；想让子节点重叠，请给子节点负 margin。';
    if (name === 'flex' || name === 'flexGrow' || name === 'flexShrink') {
      extra = 'flex / flexGrow / flexShrink 是比例，最小是 0。';
    }
    throw new Error('数值 prop 不能为负：<' + component + '> 的 ' + name + ' 收到 ' + value + '。' + extra);
  }
}
function boxProp(component, name, value) {
  /* padding / margin：数字 | [全部] | [上下, 左右] | [上, 左右, 下] |
   * [上, 右, 下, 左] | {top, right, bottom, left}（和 CSS 简写同序） */
  if (value === undefined || value === null) return undefined;
  const one = (label, v) => {
    const resolved = resolveValue(typeof v === 'function' ? v() : v);
    if (resolved === undefined || resolved === null || resolved === false) {
      throw new Error('数值 prop 传错了：<' + component + '> 的 ' + label + ' 收到 '
        + describeValue(resolved) + '，每一边都要是数字；不想设置 ' + name + ' 就整项别传。');
    }
    const num = numericProp(component, label, resolved);
    if (name === 'padding' && num < 0) {
      throw new Error('数值 prop 不能为负：<' + component + '> 的 ' + label + ' 收到 ' + num
        + '。padding 最小是 0；想把节点往外拉或与邻居重叠，请用可以为负的 margin。');
    }
    return num;
  };
  if (Array.isArray(value)) {
    if (value.length < 1 || value.length > 4) {
      throw new Error('数值 prop 传错了：<' + component + '> 的 ' + name + ' 数组收到 '
        + value.length + ' 个元素，只接受 1~4 个：[全部]、[上下, 左右]、[上, 左右, 下] 或 [上, 右, 下, 左]。');
    }
    return value.map((v, idx) => one(name + '[' + idx + ']', v));
  }
  if (typeof value === 'object') {
    const sides = ['top', 'right', 'bottom', 'left'];
    for (const k of Object.keys(value)) {
      if (!sides.includes(k)) {
        const suggestion = suggestName(k, sides);
        throw new Error('未知 prop：<' + component + '> 的 ' + name + ' 对象里有 ' + k
          + '，只接受 top / right / bottom / left。' + (suggestion ? '是不是想写 ' + suggestion + '？' : ''));
      }
    }
    const out = {};
    for (const side of sides) {
      if (value[side] !== undefined) out[side] = one(name + '.' + side, value[side]);
    }
    return out;
  }
  return one(name, value);
}
function enumProp(component, name, value, legal, aliases) {
  if (typeof value === 'string') {
    if (legal.includes(value)) return value;
    if (aliases && aliases[value] !== undefined) return aliases[value];
  }
  const candidates = legal.concat(aliases ? Object.keys(aliases) : []);
  const suggestion = typeof value === 'string' ? suggestName(value, candidates) : null;
  throw new Error('枚举 prop 传错了：<' + component + '> 的 ' + name + ' 收到 ' + describeValue(value)
    + '，只接受 ' + legal.join(' | ')
    + (aliases ? '（也接受 ' + Object.keys(aliases).join(' / ') + '）' : '') + '。'
    + (suggestion ? '是不是想写 "' + suggestion + '"？' : ''));
}
function booleanProp(component, name, value) {
  if (typeof value === 'boolean') return value;
  let msg = '布尔 prop 传错了：<' + component + '> 的 ' + name + ' 收到 ' + describeValue(value)
    + '，只接受布尔值。请写 ' + name + '={true} 或 ' + name + '={false}';
  if (typeof value === 'string') {
    msg += '；字符串 "' + value + '" 不会自动转换——"false" 在 JS 里是 truthy，'
      + '转不转都有歧义（数值字符串如 height="100" 无歧义，所以那个会转，布尔不会）';
  }
  throw new Error(msg + '。');
}
/* 绘制绑定 prop：可直接传 AnimatedValue/signal，paint 时 peek 取值，
 * 不订阅、不触发整树重展开+布局（v1.4.0 动画快路径）。传普通数字
 * 照旧。注意别在组件里 .get() 读它——那会订阅并回到整树重渲染。 */
const PAINT_BOUND_PROPS = new Set(['offsetX', 'offsetY', 'opacity', 'rotate', 'scale', 'scaleX', 'scaleY']);
function paintValue(v, fallback) {
  if (v === undefined || v === null) return fallback;
  if (isSignal(v)) { const n = Number(v.peek()); return Number.isFinite(n) ? n : fallback; }
  return v;
}
/* 渐变背景子集：linear-gradient / repeating-linear-gradient，
 * 方向 to right|to left|to bottom|to top|<deg>deg，色标 颜色 [位置%]。
 * 例：repeating-linear-gradient(to right, #e4572e 0 14px, #3a6ea5 14px 28px)
 * 位置支持 % 或 px（px 按绘制矩形对应边长换算）。解析失败抛中文错。 */
function parseGradient(value) {
  const m = /^(repeating-)?linear-gradient\((.+)\)$/.exec(String(value).trim());
  if (!m) return null;
  const parts = [];
  let depth = 0, cur = '';
  for (const ch of m[2]) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { parts.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  let angle = 180; /* 默认 to bottom */
  const dirs = { 'to top': 0, 'to right': 90, 'to bottom': 180, 'to left': 270,
    'to top right': 45, 'to bottom right': 135, 'to bottom left': 225, 'to top left': 315 };
  if (parts.length && (dirs[parts[0]] !== undefined || /^-?[\d.]+deg$/.test(parts[0]))) {
    angle = dirs[parts[0]] !== undefined ? dirs[parts[0]] : parseFloat(parts[0]);
    parts.shift();
  }
  if (parts.length < 2) return { error: '至少要两个色标' };
  const stops = [];
  for (const part of parts) {
    const sm = /^(.+?)(?:\s+(-?[\d.]+)(%|px)?)?(?:\s+(-?[\d.]+)(%|px)?)?$/.exec(part);
    if (!sm) return { error: '色标「' + part + '」看不懂' };
    const color = sm[1].trim();
    const pos = [];
    for (const [v, unit] of [[sm[2], sm[3]], [sm[4], sm[5]]]) {
      if (v === undefined) continue;
      if (unit === undefined && parseFloat(v) !== 0) {
        return { error: '色标位置「' + v + '」缺单位（只有 0 可以不写单位，其余请写 % 或 px）' };
      }
      pos.push({ v: parseFloat(v), unit: unit || 'px' });
    }
    if (!pos.length) pos.push(null);
    for (const pp of pos) stops.push({ color, pos: pp });
  }
  return { repeating: !!m[1], angle, stops };
}
function resolveProps(raw, component) {
  const src = { ...(raw || {}) };
  let styleKeys = new Set();
  if (src.style !== undefined && src.style !== null && src.style !== false) {
    if (typeof src.style !== 'object' || Array.isArray(src.style)) {
      throw new Error('prop 传错了：<' + component + '> 的 style 收到 ' + describeValue(src.style)
        + '，只接受对象，如 style={{ width: 100, background: "card" }}；canvas 里没有 CSS 字符串样式。');
    }
    styleKeys = new Set(Object.keys(src.style));
    if (styleKeys.has('style')) {
      throw new Error('prop 传错了：<' + component + '> 的 style 里不能再嵌 style，请把里面的键直接写在外层 style 里。');
    }
    Object.assign(src, src.style);
  }
  delete src.style;
  /* 未知/拼错 prop 先于值解析检查：否则 onPointerUp={() => {}} 这类
   * 函数值会被当普通函数 prop 调用掉、widht={undefined} 会被当不传删掉，
   * 都绕过白名单静默消失 */
  const known = COMPONENT_PROPS[component] || COMMON_PROPS;
  for (const k of Object.keys(src)) {
    if (!known.includes(k)) throw unknownPropError(component, k, styleKeys.has(k));
  }
  const props = {};
  for (const k in src) {
    let v = src[k];
    if (PAINT_BOUND_PROPS.has(k) && isSignal(v)) { props[k] = v; continue; }
    if (typeof v === 'function' && !HANDLER_PROPS.has(k)) v = v();
    props[k] = resolveValue(v);
  }
  /* style 与直接 prop 同名且值不同：不猜谁赢，直接报错 */
  for (const k of styleKeys) {
    if (raw && k in raw && raw[k] !== undefined && raw[k] !== null && raw[k] !== false) {
      let direct = raw[k];
      if (!(PAINT_BOUND_PROPS.has(k) && isSignal(direct))) {
        if (typeof direct === 'function' && !HANDLER_PROPS.has(k)) direct = direct();
        direct = resolveValue(direct);
      }
      if (!Object.is(direct, props[k])) {
        throw new Error('prop 冲突：<' + component + '> 同时传了 ' + k + '=' + describeValue(direct)
          + ' 和 style 里的 ' + k + '=' + describeValue(props[k]) + '，请只留一个。');
      }
    }
  }
  /* undefined / null / false（非布尔 prop）视为不传 */
  for (const k of Object.keys(props)) {
    const v = props[k];
    if (v === undefined || v === null) delete props[k];
    else if (v === false && !BOOLEAN_PROPS.has(k) && k !== 'border' && k !== 'value') delete props[k];
  }
  /* 数值转换 + 范围校验 */
  for (const k of Object.keys(props)) {
    if (k === 'padding' || k === 'margin') props[k] = boxProp(component, k, props[k]);
    else if (k === 'weight') {
      if (!['normal', 'bold', 'bolder', 'lighter'].includes(props[k])) {
        props[k] = numericProp(component, k, props[k]);
        if (props[k] < 1 || props[k] > 1000) {
          throw new Error('数值 prop 超出范围：<' + component + '> 的 weight 收到 ' + props[k]
            + '，字重只接受 1~1000 的数字或 normal / bold / bolder / lighter。');
        }
      }
    }
    else if (PAINT_BOUND_PROPS.has(k) && isSignal(props[k])) {
      const peeked = props[k].peek();
      if (typeof peeked !== 'number' || !Number.isFinite(peeked)) {
        throw new Error('数值 prop 传错了：<' + component + '> 的 ' + k
          + ' 绑定的 AnimatedValue 当前值是 ' + describeValue(peeked)
          + '，绘制绑定只接受数值 AnimatedValue（useAnimatedValue(0) 这类）。');
      }
    }
    else if (NUMERIC_PROPS.has(k) || (k === 'value' && component === 'Slider')) {
      props[k] = numericProp(component, k, props[k]);
      rangeCheck(component, k, props[k]);
    }
    else continue;
    if (props[k] === undefined) delete props[k];
  }
  /* min/max 成对校验：写反了不静默钳制 */
  for (const [lo, hi] of [['minWidth', 'maxWidth'], ['minHeight', 'maxHeight'],
      ...(component === 'Slider' ? [['min', 'max']] : [])]) {
    if (props[lo] !== undefined && props[hi] !== undefined && props[lo] > props[hi]) {
      throw new Error('数值 prop 写反了：<' + component + '> 的 ' + lo + '={' + props[lo]
        + '} 大于 ' + hi + '={' + props[hi] + '}，请把两个值换过来或改对。');
    }
  }
  /* 枚举校验 + 别名归一（flex-start -> start 等） */
  const ALIGN_VALUES = ['start', 'center', 'end', 'stretch'];
  const ALIGN_ALIASES = { 'flex-start': 'start', 'flex-end': 'end' };
  if (props.alignSelf !== undefined) {
    props.alignSelf = enumProp(component, 'alignSelf', props.alignSelf, ALIGN_VALUES, ALIGN_ALIASES);
  }
  if (component === 'Text') {
    if (props.align !== undefined) {
      props.align = enumProp(component, 'align', props.align,
        ['left', 'center', 'right'], { start: 'left', end: 'right' });
    }
  } else {
    if (props.align !== undefined) {
      props.align = enumProp(component, 'align', props.align, ALIGN_VALUES, ALIGN_ALIASES);
    }
    if (props.alignItems !== undefined) {
      props.alignItems = enumProp(component, 'alignItems', props.alignItems, ALIGN_VALUES, ALIGN_ALIASES);
    }
  }
  const JUSTIFY_VALUES = ['start', 'center', 'end', 'space-between', 'space-around', 'space-evenly'];
  if (props.justify !== undefined) {
    props.justify = enumProp(component, 'justify', props.justify, JUSTIFY_VALUES, ALIGN_ALIASES);
  }
  if (props.justifyContent !== undefined) {
    props.justifyContent = enumProp(component, 'justifyContent', props.justifyContent,
      JUSTIFY_VALUES, ALIGN_ALIASES);
  }
  if (props.variant !== undefined) {
    props.variant = enumProp(component, 'variant', props.variant, ['primary', 'ghost']);
  }
  if (props.fit !== undefined) {
    props.fit = enumProp(component, 'fit', props.fit, ['cover', 'contain', 'fill']);
  }
  if (props.cursor !== undefined) {
    props.cursor = enumProp(component, 'cursor', props.cursor,
      ['default', 'pointer', 'text', 'grab', 'grabbing', 'not-allowed', 'move']);
  }
  if (props.transition !== undefined) {
    props.transition = enumProp(component, 'transition', props.transition,
      ['slide', 'fade', 'none']);
  }
  if (props.duration !== undefined && props.duration < 0) {
    throw new Error('数值 prop 不能为负：<' + component + '> 的 duration 收到 '
      + props.duration + '，转场时长是毫秒数，最小 0（0 = 无动画直接切）。');
  }
  if (props.scale !== undefined && (props.scaleX !== undefined || props.scaleY !== undefined)) {
    throw new Error('prop 冲突：<' + component + '> 同时传了 scale 和 scaleX/scaleY，'
      + '请只留一种：等比缩放用 scale，分轴缩放用 scaleX + scaleY。');
  }
  if (component === 'ScrollList' && props.rowHeight !== undefined
      && props.estimatedRowHeight !== undefined) {
    throw new Error('prop 冲突：<ScrollList> 同时传了 rowHeight（等高行）和 '
      + 'estimatedRowHeight（变高行估算），两种模式只能选一种：'
      + '行等高留 rowHeight，行变高留 estimatedRowHeight（实测修正、只画可见行）。');
  }
  /* 浮层定位校验（v1.3.0）：
   * - position: static（默认，流内）| relative（流内，只作 absolute
   *   后代的定位基准，不支持 top/left 偏移——挪绘制位置用 offsetX/Y）
   *   | absolute（脱离流，相对最近定位祖先或根）| fixed（脱离流，
   *   相对根节点，不随滚动、逃逸祖先 clip）。
   * - top/right/bottom/left 只在 absolute/fixed 合法，可为负（探出
   *   基准框做角标）；它们定的是 margin 外框的位置，margin 照常生效。
   * - left+right 同时给且没给 width 时横向拉伸；三者都给是冲突，
   *   不猜谁赢（和别名冲突同规矩）。top/bottom/height 同理。
   * - absolute/fixed 不参与 flex 分配，flex/flexGrow/flexShrink/
   *   alignSelf 写了不会生效，直接报错。 */
  if (props.position !== undefined) {
    props.position = enumProp(component, 'position', props.position,
      ['static', 'relative', 'absolute', 'fixed']);
  }
  const posMode = props.position || 'static';
  const outOfFlow = posMode === 'absolute' || posMode === 'fixed';
  for (const side of ['top', 'right', 'bottom', 'left']) {
    if (props[side] !== undefined && !outOfFlow) {
      throw new Error('prop 不生效：<' + component + '> 传了 ' + side + '={' + props[side]
        + '}，但 ' + side + ' 只在 position="absolute"（相对定位祖先）或 position="fixed"'
        + '（相对根节点）时有效；现在 position 是 "' + posMode + '"（在布局流里），'
        + side + ' 不会生效，所以直接报错。'
        + (posMode === 'relative'
          ? 'relative 只作定位基准、不做偏移；想挪绘制位置请用 offsetX/offsetY，想脱离流定位请改 position="absolute"。'
          : '想浮起来定位请加 position="absolute"，只挪绘制位置请用 offsetX/offsetY。'));
    }
  }
  if (outOfFlow) {
    for (const k of ['flex', 'flexGrow', 'flexShrink', 'alignSelf']) {
      if (props[k] !== undefined) {
        throw new Error('prop 不生效：<' + component + '> 是 position="' + posMode
          + '"（脱离布局流），' + k + ' 没有剩余空间可瓜分、不会生效，所以直接报错。'
          + '尺寸用 width/height 或 left+right / top+bottom 拉伸，位置用 top/right/bottom/left。');
      }
    }
    if (props.left !== undefined && props.right !== undefined
        && (props.width !== undefined || props.w !== undefined)) {
      throw new Error('prop 冲突：<' + component + '> 同时传了 left、right 和 width。'
        + 'left+right 的语义是横向拉伸定宽，再给 width 就不知道听谁的，请只留一种：'
        + '拉伸留 left+right，定宽留 width + left（或 right）一边。');
    }
    if (props.top !== undefined && props.bottom !== undefined
        && (props.height !== undefined || props.h !== undefined)) {
      throw new Error('prop 冲突：<' + component + '> 同时传了 top、bottom 和 height。'
        + 'top+bottom 的语义是纵向拉伸定高，再给 height 就不知道听谁的，请只留一种：'
        + '拉伸留 top+bottom，定高留 height + top（或 bottom）一边。');
    }
  }
  if (props.longPressDelay !== undefined && props.onLongPress === undefined) {
    throw new Error('prop 不生效：<' + component + '> 传了 longPressDelay={'
      + props.longPressDelay + '} 但没传 onLongPress，这个延迟没有任何作用，所以直接报错。'
      + '请补上 onLongPress 处理函数，或删掉 longPressDelay（默认 500ms）。');
  }
  /* 布尔校验（checked="false" 这类字符串在这里被拦下） */
  for (const k of Object.keys(props)) {
    if (BOOLEAN_PROPS.has(k)) props[k] = booleanProp(component, k, props[k]);
  }
  if (props.border !== undefined && typeof props.border !== 'boolean') {
    if (typeof props.border !== 'string' || props.border === '') {
      throw new Error('prop 传错了：<' + component + '> 的 border 收到 ' + describeValue(props.border)
        + '，只接受布尔值（border / border={false}）或颜色字符串（border="line"）。');
    }
  }
  /* 事件处理函数必须是函数 */
  for (const k of Object.keys(props)) {
    if (HANDLER_PROPS.has(k) && typeof props[k] !== 'function') {
      throw new Error('prop 传错了：<' + component + '> 的 ' + k + ' 收到 ' + describeValue(props[k])
        + '，事件处理必须传函数，如 ' + k + '={() => { /* ... */ }}。');
    }
  }
  /* 颜色必须是字符串（主题 token 或 CSS 颜色） */
  for (const k of Object.keys(props)) {
    if (COLOR_PROPS.has(k) && typeof props[k] === 'string' && props[k].includes('gradient(')) {
      const g = parseGradient(props[k]);
      if (!g || g.error) {
        throw new Error('prop 传错了：<' + component + '> 的 ' + k + ' 收到 ' + describeValue(props[k])
          + '，渐变只支持 linear-gradient / repeating-linear-gradient 子集'
          + (g && g.error ? '（' + g.error + '）' : '')
          + '，如 background="repeating-linear-gradient(to right, #e4572e 0 14px, #3a6ea5 14px 28px)"。');
      }
      if (k === 'color') {
        throw new Error('prop 传错了：<' + component + '> 的 color 不能是渐变（文字渐变暂不支持），'
          + '渐变请用在 background 上。');
      }
    }
    if (COLOR_PROPS.has(k) && (typeof props[k] !== 'string' || props[k] === '')) {
      throw new Error('prop 传错了：<' + component + '> 的 ' + k + ' 收到 ' + describeValue(props[k])
        + '，颜色只接受字符串（主题 token 如 "accent"，或 CSS 颜色如 "#ff7a45"）；'
        + '不想设置颜色请传 undefined，不要传空字符串。');
    }
  }
  /* 文本类 prop */
  for (const k of ['text', 'label', 'placeholder']) {
    if (props[k] !== undefined) {
      if (typeof props[k] === 'number') props[k] = String(props[k]);
      else if (typeof props[k] !== 'string') {
        throw new Error('prop 传错了：<' + component + '> 的 ' + k + ' 收到 ' + describeValue(props[k])
          + '，只接受字符串。');
      }
    }
  }
  if (component === 'Input' && props.value !== undefined) {
    if (typeof props.value === 'number') props.value = String(props.value);
    else if (typeof props.value !== 'string') {
      throw new Error('prop 传错了：<Input> 的 value 收到 ' + describeValue(props.value)
        + '，只接受字符串。受控写法 value={draft.get()}；不想受控就别传 value，用内部状态。');
    }
  }
  if (props.src !== undefined) {
    const srcOk = (typeof props.src === 'string' && props.src !== '')
      || (props.src && typeof props.src === 'object'
        && ((typeof props.src.slice === 'function' && typeof props.src.size === 'number')
          || (typeof props.src.width === 'number' && typeof props.src.height === 'number')));
    if (!srcOk) {
      throw new Error('prop 传错了：<Image> 的 src 收到 ' + describeValue(props.src)
        + '，只接受非空图片地址字符串、Blob（解密后的图片直接喂，不用转 base64）'
        + '或 ImageBitmap。');
    }
  }
  if (props.items !== undefined && !Array.isArray(props.items)) {
    throw new Error('prop 传错了：<ScrollList> 的 items 收到 ' + describeValue(props.items)
      + '，只接受数组，如 items={todos.get()}。');
  }
  /* 别名冲突：width 与 w 同时传且值不同，不猜谁赢 */
  const ALIAS_PAIRS = [['width', 'w'], ['height', 'h'], ['flex', 'flexGrow'],
    ['background', 'bg'], ['justify', 'justifyContent'],
    ['paddingX', 'paddingHorizontal'], ['paddingY', 'paddingVertical'],
    ['marginX', 'marginHorizontal'], ['marginY', 'marginVertical']];
  if (component !== 'Text') ALIAS_PAIRS.push(['align', 'alignItems']);
  for (const [a, b] of ALIAS_PAIRS) {
    if (props[a] !== undefined && props[b] !== undefined && !Object.is(props[a], props[b])) {
      throw new Error('prop 冲突：<' + component + '> 同时传了 ' + a + '=' + describeValue(props[a])
        + ' 和 ' + b + '=' + describeValue(props[b]) + '，两者是同一个 prop 的别名，请只留一个。');
    }
  }
  /* 别名归一 */
  if (props.flex !== undefined && props.flexGrow === undefined) props.flexGrow = props.flex;
  if (component !== 'Text' && props.align !== undefined && props.alignItems === undefined) {
    props.alignItems = props.align;
  }
  if (props.justify !== undefined && props.justifyContent === undefined) props.justifyContent = props.justify;
  if (props.background !== undefined && props.bg === undefined) props.bg = props.background;
  if (props.width !== undefined && props.w === undefined) props.w = props.width;
  if (props.height !== undefined && props.h === undefined) props.h = props.height;
  return props;
}
function textOf(children) {
  const parts = [];
  (function walk(c) {
    if (c === null || c === undefined || c === false || c === true) return;
    if (Array.isArray(c)) { c.forEach(walk); return; }
    if (typeof c === 'function') { walk(c()); return; }
    if (isSignal(c)) { walk(c.get()); return; }
    parts.push(String(c));
  })(children);
  return parts.join('');
}

function hasMeaningfulChildren(children) {
  if (children === null || children === undefined || children === false
      || children === true || children === '') return false;
  if (Array.isArray(children)) return children.some(hasMeaningfulChildren);
  if (typeof children === 'function') return hasMeaningfulChildren(children());
  if (isSignal(children)) return hasMeaningfulChildren(children.get());
  return true;
}
function assertTextChildren(component, children) {
  const walk = (c) => {
    if (c === null || c === undefined || c === false || c === true) return;
    if (Array.isArray(c)) { c.forEach(walk); return; }
    if (typeof c === 'function') { walk(c()); return; }
    if (isSignal(c)) { walk(c.get()); return; }
    if (typeof c === 'string' || typeof c === 'number') return;
    throw new Error('子节点传错了：<' + component + '> 的子节点只能是文字/数字/表达式，收到一个元素。'
      + component + ' 里面不能嵌组件；想排版请用 View/Column/Row 包在外面。');
  };
  walk(children);
}
const NO_CHILDREN_HINTS = {
  Input: '输入框的文字用 value + onInput，提示文字用 placeholder。',
  Switch: '开关状态用 checked + onChange，旁边的说明文字请另放一个 <Text>。',
  Slider: '滑杆的值用 value + onChange，旁边的说明文字请另放一个 <Text>。',
  Image: '图片地址用 src。',
  Spacer: '占位大小用 width/height 或 flex。',
  Paw: '爪子大小用 size。'
};

/* ---------------- Navigator：页面栈（v1.4.0） ----------------
 * <Navigator initial="home" screens={{ home: Home, settings: Settings }}
 *            transition="slide" duration={280} hash />
 * 页面组件收到 props.navigation（同 useNavigation()）与 props.route
 * { name, params }；push(name, params) 传参、pop() 返回、replace 换顶、
 * reset 回到单页。语义：
 * - 保活：keepAlive 默认 true，栈内页面 useSignal 状态与滚动位置按
 *   栈帧保留（pop 回去还在）；离屏页不展开/不绘制/不跑 useFrame。
 *   keepAlive={false} 时被盖住的页在转场结束后销毁状态。
 * - pop/replace 掉的帧转场结束后销毁其 hook/state，不泄漏。
 * - 转场 slide（推入右滑入、返回左滑回）/ fade / none；转场中途
 *   两页同画、命中只给顶页（防转场中误点下层）。
 * - hash：hash={true} 时 push/pop 同步 location.hash（#/页名），
 *   浏览器返回键触发 hashchange 自动 pop；不传则不碰地址栏。
 * - 返回手势：左边缘（24px 内）按下右滑超 60px 自动 pop（canPop 时）。
 */
function navController(app, path, state) {
  if (state.controller) return state.controller;
  /* screens 每次 expand 写回 state（见 Navigator 展开处），控制器读最新一份，
   * 挂载后动态新增/删除页面（登录后注册、按权限增删）立刻生效，
   * 不闭包捕获首帧 screens。 */
  const screens = () => state.screens || {};
  const ctl = {
    push(name, params) { ctl._go(name, params, 'push'); },
    replace(name, params) { ctl._go(name, params, 'replace'); },
    reset(name, params) {
      if (!screens()[name]) throw navUnknown(name, screens());
      const old = state.stack;
      const prevTransition = state.transition;
      state.stack = [{ name, params: params || {}, key: 'f' + (++state.seq) }];
      state.transition = null;
      old.forEach(fr => cleanupNavFrame(app, path, fr));
      /* 转场中途 reset：被 pop 掉的 from 帧不在 stack 里，单独销毁防泄漏 */
      if (prevTransition && !old.includes(prevTransition.from)) {
        cleanupNavFrame(app, path, prevTransition.from);
      }
      syncNavHash(state);
      app.requestRender();
    },
    pop() {
      if (state.stack.length <= 1) return false;
      const from = state.stack[state.stack.length - 1];
      const to = state.stack[state.stack.length - 2];
      state.stack = state.stack.slice(0, -1);
      startNavTransition(app, state, from, to, -1);
      syncNavHash(state);
      app.requestRender();
      return true;
    },
    canPop() { return state.stack.length > 1; },
    current() {
      const top = state.stack[state.stack.length - 1];
      return { name: top.name, params: top.params, depth: state.stack.length };
    },
    _go(name, params, mode) {
      if (!screens()[name]) throw navUnknown(name, screens());
      const from = state.stack[state.stack.length - 1];
      const to = { name, params: params || {}, key: 'f' + (++state.seq) };
      state.stack = mode === 'replace'
        ? [...state.stack.slice(0, -1), to] : [...state.stack, to];
      /* replace 的旧帧必须销毁：有转场时转场结束销毁，无转场
       * （none/duration=0/减少动态效果）立即销毁，不能假设
       * state.transition 非空（v1.4.0 在这里崩溃）。 */
      startNavTransition(app, state, from, to, 1, mode === 'replace');
      syncNavHash(state);
      app.requestRender();
    }
  };
  state.controller = ctl;
  return ctl;
}
function navUnknown(name, screens) {
  const suggestion = suggestName(String(name), Object.keys(screens));
  return new Error('导航传错了：没有叫 ' + describeValue(name) + ' 的页面，screens 里只有 '
    + Object.keys(screens).join(' / ') + '。' + (suggestion ? '是不是想写 "' + suggestion + '"？' : ''));
}
function startNavTransition(app, state, from, to, dir, forceDestroyFrom) {
  const destroyFrom = !!forceDestroyFrom || dir < 0 || state.keepAlive === false;
  /* 转场中途又导航：上一段转场若要销毁 from 帧，现在就销毁，别泄漏；
   * 但它若正是这次的 from/to（保活页被重新推入）则不能动。 */
  const prev = state.transition;
  if (prev && prev.destroyFrom && prev.from !== from && prev.from !== to) {
    cleanupNavFrame(app, state.path, prev.from);
  }
  const type = state.transitionType || 'slide';
  const duration = state.duration ?? 280;
  if (type === 'none' || duration === 0 || prefersReducedMotion()) {
    state.transition = null;
    if (destroyFrom) cleanupNavFrame(app, state.path, from);
    return;
  }
  state.transition = { from, to, dir, type, duration, start: performance.now(),
    destroyFrom };
}
function cleanupNavFrame(app, navPath, frame) {
  if (!frame) return;
  const prefix = navPath + '/page/' + frame.key;
  for (const k of [...app.hookStore.keys()]) if (k.startsWith(prefix)) app.hookStore.delete(k);
  for (const k of [...app.stateStore.keys()]) if (k.startsWith(prefix)) app.stateStore.delete(k);
}
function syncNavHash(state) {
  if (!state.hashEnabled || typeof location === 'undefined') return;
  const top = state.stack[state.stack.length - 1];
  const target = '#/' + top.name;
  if (location.hash !== target) {
    state._hashWriting = true;
    location.hash = target;
    setTimeout(() => { state._hashWriting = false; }, 0);
  }
}
function expand(app, vnode, path) {
  if (vnode === null || vnode === undefined || vnode === false || vnode === true) return null;
  if (typeof vnode === 'string' || typeof vnode === 'number') {
    return makeNode(app, 'Text', { text: String(vnode) }, [], path, undefined);
  }
  if (Array.isArray(vnode)) {
    const kids = [];
    vnode.forEach((c, idx) => { const e = expand(app, c, path + '/' + idx); if (e) kids.push(e); });
    return makeNode(app, 'Fragment', {}, kids, path, undefined);
  }
  if (typeof vnode === 'function') vnode = jsx(vnode, {});
  const type = vnode.type;
  if (type === Fragment) {
    for (const k of Object.keys(vnode.props || {})) {
      const v = vnode.props[k];
      if (k !== 'key' && v !== undefined && v !== null && v !== false) {
        throw new Error('未知 prop：<> Fragment 的 ' + k + ' 不存在，Fragment 只用来分组、'
          + '不能带样式或布局 prop；需要盒子请用 <View> / <Column> / <Row>。');
      }
    }
    const kids = expandChildren(app, vnode.children, path);
    return makeNode(app, 'Fragment', {}, kids, path, vnode.key);
  }
  if (typeof type === 'function' && !type._builtin) {
    const hookKey = path + '|' + (type.name || 'component') + '|' + (vnode.key ?? '');
    if (!app.hookStore.has(hookKey)) app.hookStore.set(hookKey, []);
    const prevCtx = hookCtx;
    hookCtx = { slots: app.hookStore.get(hookKey), index: 0, app, key: hookKey };
    let result;
    try {
      result = type({ ...(vnode.props || {}), children: vnode.children });
    } finally { hookCtx = prevCtx; }
    return expand(app, result, path + '/c');
  }
  let name = null;
  if (typeof type === 'function' && type._builtin) name = type._builtin;
  else if (typeof type === 'string') name = BUILTINS[type] ? type : LOWERCASE_ALIASES[type.toLowerCase()];
  if (!name) throw new Error('未知组件 <' + String(type && type.name || type) + '>，内置组件有：' + Object.keys(BUILTINS).join(' / ') + '，自定义组件请用大写开头的函数');
  const props = resolveProps(vnode.props, name);
  let children = [];
  if (name === 'Text' || name === 'Button') {
    assertTextChildren(name, vnode.children);
    if (props.text !== undefined && props.label !== undefined) {
      throw new Error('prop 冲突：<Button> 同时传了 text 和 label，两者都是按钮文字，请只留一个。');
    }
    if ((props.text !== undefined || props.label !== undefined)
        && hasMeaningfulChildren(vnode.children)) {
      throw new Error('prop 冲突：<' + name + '> 同时传了 '
        + (props.label !== undefined ? 'label' : 'text')
        + ' 和子节点文字，两者只会显示一个，请只留一个。');
    }
    props.text = props.text !== undefined ? props.text : textOf(vnode.children);
    if (name === 'Button' && props.label !== undefined) props.text = props.label;
  } else if (name === 'Navigator') {
    if (hasMeaningfulChildren(vnode.children)) {
      throw new Error('子节点传错了：<Navigator> 不接受子节点，页面用 screens={{ home: Home, ... }} 传。');
    }
    const screens = props.screens;
    if (!screens || typeof screens !== 'object' || Array.isArray(screens)
        || !Object.keys(screens).length) {
      throw new Error('prop 传错了：<Navigator> 的 screens 收到 ' + describeValue(screens)
        + '，只接受 { 页名: 页面组件函数 } 对象，如 screens={{ home: Home, settings: Settings }}。');
    }
    for (const [k, fn] of Object.entries(screens)) {
      if (typeof fn !== 'function' || fn._builtin) {
        throw new Error('prop 传错了：<Navigator> 的 screens.' + k + ' 收到 ' + describeValue(fn)
          + '，页面必须是自定义组件函数（返回 JSX），不能是内置组件或普通值。');
      }
    }
    const stateKey = path + '|Navigator|' + (vnode.key ?? '');
    if (!app.stateStore.has(stateKey)) app.stateStore.set(stateKey, {});
    const state = app.stateStore.get(stateKey);
    state.path = path;
    state.screens = screens;
    state.transitionType = props.transition || 'slide';
    state.duration = props.duration ?? 280;
    state.hashEnabled = !!props.hash;
    state.keepAlive = props.keepAlive !== false;
    if (!state.stack) {
      const initial = props.initial !== undefined ? props.initial : Object.keys(screens)[0];
      if (!screens[initial]) throw navUnknown(initial, screens);
      state.initial = initial;
      state.seq = 0;
      state.stack = [{ name: initial, params: {}, key: 'f0' }];
      state.transition = null;
    } else if (props.initial !== undefined && props.initial !== state.initial) {
      /* initial 只管首帧：挂载后改它不会跳页，静默忽略最坑人，直接报错指路。
       * 真想换起始页用 navigation.reset(name)；想整栈重挂给 Navigator 换 key。 */
      throw new Error('prop 不生效：<Navigator> 的 initial 从 ' + describeValue(state.initial)
        + ' 改成了 ' + describeValue(props.initial)
        + '，但 initial 只在首帧生效，改它不会跳页，所以直接报错。'
        + '跳到别的页面用 navigation.reset(' + describeValue(props.initial)
        + ')（或 push）；想让整个导航栈从头来，给 <Navigator> 换一个 key 重新挂载。');
    }
    /* screens 动态删页：栈里（含转场中）还有帧在用被删的页时报错说清，
     * 不崩在 screens[fr.name] 是 undefined 上。先 reset/pop 离开该页再删。 */
    const liveFrames = state.transition
      ? [...state.stack, state.transition.from] : state.stack;
    for (const fr of liveFrames) {
      if (!screens[fr.name]) {
        throw new Error('screens 传错了：页面 ' + describeValue(fr.name)
          + ' 还在导航栈里（当前栈：' + state.stack.map(f => f.name).join(' → ')
          + '），但 screens 里已经没有它了，正在显示/保活的页面不能直接删。'
          + '请先 navigation.reset()/pop() 离开该页，再从 screens 移除；'
          + '或者把该页保留在 screens 里。screens 现在只有 '
          + Object.keys(screens).join(' / ') + '。');
      }
    }
    const controller = navController(app, path, state);
    state.controller = controller;
    if (!app._navigators) app._navigators = new Map();
    app._navigators.set(path, { state, controller });
    const frames = state.transition
      ? [state.transition.from, state.transition.to]
      : [state.stack[state.stack.length - 1]];
    app._navStack = app._navStack || [];
    app._navStack.push(controller);
    try {
      children = frames.map(fr => {
        const pageNode = expand(app,
          jsx(screens[fr.name], { ...fr.params, navigation: controller,
            route: { name: fr.name, params: fr.params } }),
          path + '/page/' + fr.key);
        if (pageNode) { pageNode._navFrame = fr.key; pageNode._navName = fr.name; }
        return pageNode;
      }).filter(Boolean);
    } finally { app._navStack.pop(); }
  } else if (name === 'ScrollList') {
    const items = props.items || [];
    const renderItem = props.renderItem;
    if (renderItem && hasMeaningfulChildren(vnode.children)) {
      throw new Error('子节点传错了：<ScrollList> 同时传了 renderItem 和子节点，子节点不会显示。'
        + '用 items + renderItem 渲染行，或者去掉 renderItem 直接写子节点，二选一。');
    }
    if (!renderItem && items.length) {
      throw new Error('prop 缺失：<ScrollList> 传了 items（' + items.length
        + ' 条）就必须传 renderItem={(item, index) => ...}，否则行画不出来。');
    }
    children = items.map((item, idx) => {
      const rowVNode = renderItem ? renderItem(item, idx) : null;
      const rowKey = rowVNode && rowVNode.key !== undefined ? rowVNode.key
        : (item && typeof item === 'object' && item.id !== undefined ? item.id : idx);
      return expand(app, rowVNode, path + '/row/' + rowKey);
    }).filter(Boolean);
    if (!renderItem) children = expandChildren(app, vnode.children, path);
    for (const row of children) {
      if (row.props.position === 'absolute' || row.props.position === 'fixed') {
        throw new Error('prop 不生效：<ScrollList> 的行占满整行槽位，行上的 position="'
          + row.props.position + '" 不会生效，所以直接报错。'
          + '角标/浮层请放在行内部（行写 position="relative" 作基准，里面放 absolute），'
          + '全屏浮层请挂在 ScrollList 外层用 position="fixed"。');
      }
      if (row.props.zIndex !== undefined) {
        throw new Error('prop 不生效：<ScrollList> 的行按顺序绘制、互不重叠，行上的 zIndex '
          + '不会生效，所以直接报错。zIndex 只在普通容器的同父兄弟间排序。');
      }
      for (const k of ['flex', 'flexGrow', 'flexShrink', 'alignSelf']) {
        if (row.props[k] !== undefined) {
          throw new Error('prop 不生效：<ScrollList> 的行占满整行宽高，行上的 ' + k
            + ' 不会生效，所以直接报错。行高用 ScrollList 的 rowHeight，'
            + '行内排版在行组件内部用 Row/Column，行与槽位的间距用行上的 margin。');
        }
      }
    }
  } else if (name === 'ScrollView') {
    children = expandChildren(app, vnode.children, path);
    for (const child of children) {
      for (const k of ['flex', 'flexGrow', 'flexShrink']) {
        if (child.props[k] !== undefined && child.props[k] > 0) {
          throw new Error('prop 不生效：<ScrollView> 的内容高度按子节点固有高度算'
            + '（内容可以比容器高，这正是滚动的意义），直接子节点上的 ' + k
            + ' 没有「剩余空间」可瓜分/压缩，所以直接报错。'
            + '想占固定高度请写 height；想撑开间距请用固定高度的 <Spacer height={n} />；'
            + 'flex 用在更深层、高度确定的容器里（如固定 height 的 View 内的 Row）不受影响。');
        }
      }
    }
  } else if (NO_CHILDREN_HINTS[name]) {
    if (hasMeaningfulChildren(vnode.children)) {
      throw new Error('子节点传错了：<' + name + '> 不接受子节点，传了也不会显示。'
        + NO_CHILDREN_HINTS[name]);
    }
  } else {
    children = expandChildren(app, vnode.children, path);
  }
  const node = makeNode(app, name, props, children, path, vnode.key);
  if (name === 'Text' && props.selectable) {
    if (!app._selectables) app._selectables = [];
    app._selectables.push(node);
  }
  if (name === 'Navigator') {
    node._navState = app._navigators.get(path).state;
  }
  if (name === 'Switch') app._switches.push(node);
  if (name === 'ScrollList' || name === 'ScrollView') {
    app._scrollables.push(node);
    if (props.resetScroll !== undefined) {
      if (node.state.lastResetScroll !== undefined && node.state.lastResetScroll !== props.resetScroll) {
        node.state.scrollY = 0;
        node.state.scrollVel = 0;
      }
      node.state.lastResetScroll = props.resetScroll;
    }
  }
  if (name === 'Input' && props.shake !== undefined) {
    if (node.state.lastShake !== undefined && node.state.lastShake !== props.shake) {
      node.state.shakeUntil = performance.now() + 420;
    }
    node.state.lastShake = props.shake;
  }
  return node;
}
function expandChildren(app, children, path) {
  const list = Array.isArray(children) ? children : [children];
  const out = [];
  list.forEach((c, idx) => {
    if (Array.isArray(c)) {
      c.forEach((cc, j) => { const e = expand(app, cc, path + '/' + idx + '.' + j); if (e) out.push(e); });
    } else {
      const e = expand(app, c, path + '/' + idx);
      if (e) out.push(e);
    }
  });
  return out;
}
function makeNode(app, type, props, children, path, key) {
  const stateKey = path + '|' + type + '|' + (key ?? '');
  if (!app.stateStore.has(stateKey)) app.stateStore.set(stateKey, {});
  return { type, props, children, path, key, state: app.stateStore.get(stateKey),
           rect: { x: 0, y: 0, w: 0, h: 0 }, _cache: new Map(),
           /* 子树里有没有 fixed：ScrollView 绘制剔除滚出视口的子节点时，
            * 带 fixed 后代的不能剔（fixed 要逃逸出来画在根层） */
           _hasFixed: props.position === 'fixed'
             || children.some(c => c._hasFixed) };
}
/* ---------------- 浮层定位（v1.3.0） ----------------
 * position 四种：
 * - static（默认）：在布局流里。
 * - relative：在流里，只作 absolute 后代的定位基准（不做偏移）。
 * - absolute：脱离流（不占父空间、不参与 flex/gap/justify、不撑大
 *   父 intrinsic 尺寸），相对最近的定位祖先（relative/absolute/
 *   fixed）的 border-box 定位；没有定位祖先则相对根节点。
 *   例外：ScrollView 是定位边界——它内部的 absolute 相对内容盒
 *   定位、随内容滚动、被视口裁剪（哪怕 ScrollView 外有定位祖先，
 *   也不逃出去；想不跟滚用 fixed 或把浮层挂到 ScrollView 外）。
 * - fixed：脱离流，相对根节点（canvas）定位；不随任何滚动，
 *   逃逸祖先 clip/offset/opacity，画在整棵树之上（fixed 之间按
 *   zIndex、再按出现顺序），命中也最先。遮罩/底部菜单/Toast 用它。
 * top/right/bottom/left 定 margin 外框的位置（margin 照常生效，
 * border-box 在 margin 内侧），可为负探出基准框；left+right 拉伸
 * 宽度、top+bottom 拉伸高度（与 width/height 冲突会报错）；单边 +
 * 内容/显式尺寸定位；一边都不给默认贴基准左上（0,0）。offsetX/Y
 * 绘制偏移在定位结果上继续叠加，命中跟随。
 * z 序只在同父兄弟间比较（不做全局 z 序，免得命中/裁剪语义爆炸）：
 * 排序键 (zIndex ?? 0, 是否脱离流, 文档顺序)——默认流内在下、
 * absolute/fixed 在上、后写的在上；显式 zIndex 可跨越这个默认
 * （流内 zIndex=2 能盖住默认 absolute，absolute zIndex=-1 能沉到
 * 流内之下）。父节点的子树作为整体参与祖父层的排序，子节点
 * zIndex 再大也跳不出父节点那一层（和 CSS 层叠上下文同理）。
 * fixed 是唯一例外：它在根层统一排序，所以 fixed 之间是全局 z 序。 */
function isOutOfFlow(node) {
  return node.props.position === 'absolute' || node.props.position === 'fixed';
}
function isPositioned(node) {
  const p = node.props.position;
  return p === 'relative' || p === 'absolute' || p === 'fixed';
}
function sortedChildren(node) {
  return node.children
    .map((c, idx) => [c, idx])
    .sort((a, b) =>
      ((a[0].props.zIndex ?? 0) - (b[0].props.zIndex ?? 0))
      || ((isOutOfFlow(a[0]) ? 1 : 0) - (isOutOfFlow(b[0]) ? 1 : 0))
      || (a[1] - b[1]))
    .map(([c]) => c);
}

/* ---------------- 布局：简化 Flexbox ----------------
 * margin 是真实现的外边距：占空间但不画背景、不响应点击（命中测试
 * 只看 border-box 的 rect）。主轴上 margin 与 gap 叠加、相邻 margin
 * 不折叠（和 CSS 不同）；交叉轴 stretch 时子节点尺寸 = 父内容区
 * 减去自己的交叉轴 margin；center/end 按含 margin 的外框对齐。
 * flexShrink 默认 0（和 CSS 默认 1 不同，保持旧版「不传不压缩、
 * 溢出照旧」的语义）；传了才在主轴空间不足时按
 * flexShrink × 基础尺寸 的比例压缩（CSS 同款），下限是
 * minWidth/minHeight（没传则 0），某行压到下限后剩余缺口
 * 再分配给还能压的兄弟节点。
 */
function box4(p, name) {
  /* name 打底，nameX/Y（或 Horizontal/Vertical）覆盖，单边优先级最高。
   * 数组简写与 CSS 同序：[全部] / [上下, 左右] / [上, 左右, 下] / [上, 右, 下, 左] */
  let t = 0, r = 0, b = 0, l = 0;
  const v = p[name];
  if (typeof v === 'number') { t = r = b = l = v; }
  else if (Array.isArray(v)) {
    if (v.length === 1) { t = r = b = l = v[0]; }
    else if (v.length === 2) { t = b = v[0]; r = l = v[1]; }
    else if (v.length === 3) { t = v[0]; r = l = v[1]; b = v[2]; }
    else { t = v[0]; r = v[1]; b = v[2]; l = v[3]; }
  }
  else if (v) { t = v.top || 0; r = v.right || 0; b = v.bottom || 0; l = v.left || 0; }
  const px = p[name + 'X'] ?? p[name + 'Horizontal'];
  const py = p[name + 'Y'] ?? p[name + 'Vertical'];
  if (px !== undefined) l = r = px;
  if (py !== undefined) t = b = py;
  if (p[name + 'Top'] !== undefined) t = p[name + 'Top'];
  if (p[name + 'Right'] !== undefined) r = p[name + 'Right'];
  if (p[name + 'Bottom'] !== undefined) b = p[name + 'Bottom'];
  if (p[name + 'Left'] !== undefined) l = p[name + 'Left'];
  return { t, r, b, l };
}
function pad4(p) { return box4(p, 'padding'); }
function margin4(p) { return box4(p, 'margin'); }
function clampSize(v, min, max) {
  if (max !== undefined) v = Math.min(v, max);
  if (min !== undefined) v = Math.max(v, min);
  return v;
}
function fontOf(p) {
  return (p.weight || 400) + ' ' + (p.size || 15) + 'px ' + (p.mono ? MONO : FONT);
}
/* 文字宽度缓存：measureText 是全量重绘里少数真正贵的调用之一，
 * 而同一批文字（按钮标签、居中文本、省略号二分、换行前缀）在
 * 动画帧、滚动、hover 重绘时会被反复量。宽度只取决于 font 与
 * 文本（库只用系统字体栈，无 webfont 迟到加载使缓存失效的问题），
 * 故以 ctx.font + 文本为键做每 app 的 LRU 缓存，上限 2000 条；
 * 超长字符串不入缓存，避免大段文本把键内存吃满。调用前必须
 * 已设好 ctx.font（现有全部调用点都满足）。 */
const TEXT_WIDTH_CACHE_MAX = 2000;
function textWidth(app, text) {
  const ctx = app.ctx;
  const str = String(text);
  if (str.length > 512) return ctx.measureText(str).width;
  const cache = app._textWidthCache || (app._textWidthCache = new Map());
  const key = ctx.font + '\u0000' + str;
  const hit = cache.get(key);
  if (hit !== undefined) {
    cache.delete(key); cache.set(key, hit); /* LRU：命中刷新新旧顺序 */
    if (app.stats) app.stats.textCacheHits++;
    return hit;
  }
  const w = ctx.measureText(str).width;
  if (app.stats) app.stats.textMeasures++;
  cache.set(key, w);
  if (cache.size > TEXT_WIDTH_CACHE_MAX) cache.delete(cache.keys().next().value);
  return w;
}
function wrapLines(app, text, p, maxW) {
  const ctx = app.ctx;
  ctx.font = fontOf(p);
  if (!p.wrap || !isFinite(maxW)) return String(text).split('\n');
  const lines = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const ch of para) {
      if (textWidth(app, line + ch) > maxW && line) { lines.push(line); line = ch; }
      else line += ch;
    }
    lines.push(line);
  }
  return lines;
}
function ellipsize(app, text, p, maxW) {
  const ctx = app.ctx;
  ctx.font = fontOf(p);
  text = String(text);
  if (maxW <= 0) return '';
  if (textWidth(app, text) <= maxW) return text;
  let lo = 0, hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (textWidth(app, text.slice(0, mid) + '…') <= maxW) lo = mid; else hi = mid - 1;
  }
  return text.slice(0, lo) + '…';
}

/* 容器子节点测量（两遍）：先量非 flex 子节点，再把剩余主轴空间
 * 按 flexGrow 比例分给 flex 子节点并以此为可用尺寸测量——否则
 * Row 里 flex={1} 的列会被按无限宽测量，里面的 wrap 长文本不换行、
 * 自然宽巨大，把兄弟节点挤出容器（剪贴汪原型实测撞到）。
 * flex 子节点的 baseMain 取分到的份额（近似 CSS flex-basis:0 的效果
 * 在有固定兄弟时的表现）；份额为负时钳到 0。 */
function measureKids(app, node, innerW, innerH, isRow, gap) {
  const kids = node.children;
  const sizes = new Array(kids.length).fill(null);
  const margins = kids.map(c => margin4(c.props));
  const growOf = c => c.props.flexGrow || 0;
  /* absolute/fixed 脱离流：不测量进父尺寸、不占 gap（sizes 留 null） */
  const flowKids = kids.filter(c => !isOutOfFlow(c));
  const totalGrow = flowKids.reduce((sum, c) => sum + growOf(c), 0);
  let usedMain = gap * Math.max(0, flowKids.length - 1);
  kids.forEach((child, idx) => {
    if (isOutOfFlow(child)) return;
    if (growOf(child) > 0 && totalGrow > 0) return;
    const m = margins[idx];
    sizes[idx] = measure(app, child,
      isRow ? Infinity : (isFinite(innerW) ? Math.max(0, innerW - m.l - m.r) : Infinity),
      isRow ? (isFinite(innerH) ? Math.max(0, innerH - m.t - m.b) : Infinity) : Infinity);
    usedMain += isRow ? sizes[idx].w + m.l + m.r : sizes[idx].h + m.t + m.b;
  });
  if (totalGrow > 0) {
    const innerMain = isRow ? innerW : innerH;
    kids.forEach((child, idx) => {
      if (isOutOfFlow(child) || growOf(child) <= 0) return;
      const m = margins[idx];
      const share = isFinite(innerMain)
        ? Math.max(0, (innerMain - usedMain) * (growOf(child) / totalGrow)
            - (isRow ? m.l + m.r : m.t + m.b))
        : Infinity;
      sizes[idx] = measure(app, child,
        isRow ? share : (isFinite(innerW) ? Math.max(0, innerW - m.l - m.r) : Infinity),
        isRow ? (isFinite(innerH) ? Math.max(0, innerH - m.t - m.b) : Infinity) : share);
      /* 主轴尺寸以份额为准（内容更窄也不回吐给兄弟，和 flex 语义一致） */
      if (isFinite(share)) {
        sizes[idx] = isRow ? { w: share, h: sizes[idx].h }
                           : { w: sizes[idx].w, h: share };
      }
    });
  }
  return sizes;
}
function measure(app, node, availW, availH) {
  const key = availW + '|' + availH;
  if (node._cache.has(key)) return node._cache.get(key);
  const p = node.props, ctx = app.ctx;
  let size;
  switch (node.type) {
    case 'Text': {
      const lines = wrapLines(app, p.text ?? '', p, availW);
      ctx.font = fontOf(p);
      const w = Math.max(0, ...lines.map(l => textWidth(app, l)));
      node._lines = lines;
      size = { w: Math.ceil(w), h: lines.length * (p.lineHeight ?? Math.round((p.size || 15) * 1.45)) };
      break;
    }
    case 'Button': {
      ctx.font = fontOf({ size: p.size || 15, weight: 600 });
      size = { w: Math.ceil(textWidth(app, p.text || '')) + (p.padX ?? 20) * 2, h: p.h ?? 46 };
      break;
    }
    case 'Input': size = { w: isFinite(availW) ? Math.max(0, availW) : 220, h: p.h ?? 48 }; break;
    case 'Switch': size = { w: 54, h: 32 }; break;
    case 'Slider': size = { w: isFinite(availW) ? Math.max(0, availW) : 180, h: 34 }; break;
    case 'Paw': size = { w: p.size || 44, h: p.size || 44 }; break;
    case 'Spacer': size = { w: p.w || 0, h: p.h || 0 }; break;
    case 'Image': size = { w: p.w ?? 120, h: p.h ?? 90 }; break;
    case 'Navigator':
      size = { w: isFinite(availW) ? Math.max(0, availW) : 300,
               h: p.h ?? (isFinite(availH) ? Math.max(0, availH) : 240) };
      break;
    case 'ScrollList': case 'ScrollView':
      /* 滚动容器自身尺寸：宽默认占满可用宽，高默认占满可用高（可用高无限时
       * 240）。所以嵌在 ScrollView 里的 ScrollList/ScrollView 不写 height
       * 就是 240 高；想让它占满外层请给外层定高后用 flex={1}（它在
       * Column 里时）或直接写 height。内容高度不影响容器自身尺寸。 */
      size = { w: isFinite(availW) ? Math.max(0, availW) : 300,
               h: p.h ?? (isFinite(availH) ? Math.max(0, availH) : 240) };
      break;
    default: { /* Column / Row / View / Fragment */
      const isRow = node.type === 'Row';
      const pad = pad4(p), gap = p.gap || 0;
      const innerW = isFinite(availW) ? Math.max(0, availW - pad.l - pad.r) : Infinity;
      const innerH = isFinite(availH) ? Math.max(0, availH - pad.t - pad.b) : Infinity;
      let main = 0, cross = 0, flowCount = 0;
      const kidSizes = measureKids(app, node, innerW, innerH, isRow, gap);
      node.children.forEach((child, idx) => {
        if (isOutOfFlow(child)) return; /* 浮层不撑大父 intrinsic 尺寸 */
        flowCount++;
        const m = margin4(child.props);
        const cs = kidSizes[idx];
        main += isRow ? cs.w + m.l + m.r : cs.h + m.t + m.b;
        cross = Math.max(cross, isRow ? cs.h + m.t + m.b : cs.w + m.l + m.r);
      });
      if (flowCount > 1) main += gap * (flowCount - 1);
      size = isRow
        ? { w: main + pad.l + pad.r, h: cross + pad.t + pad.b }
        : { w: cross + pad.l + pad.r, h: main + pad.t + pad.b };
      break;
    }
  }
  if (p.w !== undefined && node.type !== 'Spacer') size.w = p.w;
  if (p.h !== undefined) size.h = p.h;
  size.w = clampSize(size.w, p.minWidth, p.maxWidth);
  size.h = clampSize(size.h, p.minHeight, p.maxHeight);
  size.w = Math.max(0, size.w);
  size.h = Math.max(0, size.h);
  node._cache.set(key, size);
  return size;
}

/* ---------------- 滚动共享层（ScrollList / ScrollView 共用） ----------------
 * 两种滚动容器共用同一套状态与手势：state.scrollY / state.scrollVel、
 * 滚轮、拖拽、惯性、滚动条、嵌套链式消费。区别只在内容怎么来：
 * ScrollList 是等高行虚拟化，ScrollView 是任意子节点全量布局。
 *
 * 受控/非受控（与 Input value / Switch checked 同风格）：
 * - 不传 scrollTop：非受控，位置存内部 state，onScroll 只做通知。
 * - 传 scrollTop：受控，显示位置以 prop 为准（钳制到可滚范围）；
 *   滚轮/拖拽/惯性不直接改显示位置，而是算出目标值调 onScroll(v)，
 *   父组件把新值写回 scrollTop 才真的动。只传 scrollTop 不接 onScroll
 *   等于锁死滚动（和受控 Input 不接 onInput 一样）。
 * scrollTop 可以传负数或超过最大值，显示时钳制（和 opacity 同类：
 * 程序算出来的位置越界是常态，钳制比报错合理）；但类型传错仍报错。
 *
 * 嵌套滚动：滚轮优先内层，内层到边界后剩余 delta 继续传给外层，
 * 一层层往外；全部到边界则不拦截，页面自己滚。拖拽绑定按下时
 * 最内层「可滚」的容器（内层内容不超高则绑外层），拖到边界不转交
 * 外层——手势中途换目标会跳。惯性只作用于被拖的那个容器。
 */
function isScrollable(node) { return node.type === 'ScrollList' || node.type === 'ScrollView'; }
function contentHeightOf(node) {
  if (node.type === 'ScrollList') {
    if (node.props.estimatedRowHeight !== undefined) {
      return node._contentH ?? node.children.length * node.props.estimatedRowHeight;
    }
    return node.children.length * (node.props.rowHeight ?? 52);
  }
  return node._contentH || 0; /* ScrollView 在 layout 时算好 */
}
function maxScrollOf(node) {
  return Math.max(0, contentHeightOf(node) - node.rect.h);
}
function scrollYOf(node) {
  const raw = node.props.scrollTop !== undefined ? node.props.scrollTop : (node.state.scrollY || 0);
  return Math.max(0, Math.min(raw, maxScrollOf(node)));
}
/* 统一的「滚到 v」：钳制、写状态（非受控）、回调 onScroll。
 * 返回实际生效的位置。布局钳制不走这里（不回调，避免渲染中触发用户代码）。 */
function setScroll(app, node, v) {
  const clamped = Math.max(0, Math.min(v, maxScrollOf(node)));
  const prev = scrollYOf(node);
  if (node.props.scrollTop === undefined) node.state.scrollY = clamped;
  if (clamped !== prev && typeof node.props.onScroll === 'function') node.props.onScroll(clamped);
  /* ScrollList 的行在绘制时按 scrollY 现算，repaint 就够；ScrollView 的
   * 子节点 rect 在布局时已含滚动偏移，必须 relayout 内容才会真的动。 */
  if (node.type === 'ScrollView') app.relayout(); else app.repaint();
  return clamped;
}

/* 每行在原文中的起始字符偏移（选字映射用）。wrapLines 的行是原文
 * 子串（换行符被吃掉），顺序匹配即可还原偏移。 */
function lineStartsOf(text, lines) {
  const starts = [];
  let pos = 0;
  for (const line of lines) {
    if (line === '') { starts.push(pos); if (text[pos] === '\n') pos++; continue; }
    const idx = text.indexOf(line, pos);
    starts.push(idx >= 0 ? idx : pos);
    pos = (idx >= 0 ? idx : pos) + line.length;
    if (text[pos] === '\n') pos++;
  }
  return starts;
}
/* env: { anchor, root } —— anchor 是当前 absolute 后代的定位基准框
 * （最近定位祖先的 border-box，或 ScrollView 内容盒，或根），
 * root 是根节点框（fixed 的基准）。没传 env 的入口（根、ScrollList
 * 行）以节点自身框为 anchor/root。 */
function layout(app, node, x, y, w, h, env) {
  node.rect = { x, y, w, h };
  const p = node.props;
  if (node.type === 'Text') {
    node._lines = wrapLines(app, p.text ?? '', p, w);
    node._lineStarts = lineStartsOf(String(p.text ?? ''), node._lines);
    return;
  }
  if (node.type === 'Navigator') {
    /* 每页撑满 Navigator 框；转场偏移在 paint 时按进度平移 */
    node.children.forEach(c => layout(app, c, x, y, w, h, env));
    return;
  }
  const ownEnv = env || { anchor: node.rect, root: node.rect };
  /* 本节点是定位节点时，它成为后代 absolute 的基准；否则沿用上层基准 */
  const childEnv = isPositioned(node)
    ? { anchor: node.rect, root: ownEnv.root }
    : ownEnv;
  if (node.type === 'ScrollView') { layoutScrollView(app, node, x, y, w, h, childEnv); return; }
  if (!['Column', 'Row', 'View', 'Fragment'].includes(node.type)) return;
  layoutFlex(app, node, x, y, w, h, childEnv);
}

/* absolute/fixed 子节点定位：anchor 是基准框（absolute 用最近定位
 * 祖先/ScrollView 内容盒/根，fixed 用根）。尺寸：显式 width/height
 * 优先；left+right 拉伸宽、top+bottom 拉伸高；否则按内容测量，
 * 测量可用宽/高扣掉已定边与 margin（wrap 文本不会探出基准框，
 * 除非显式尺寸或负边）。位置：边定 margin 外框，border-box 内缩
 * margin；一边都不给贴基准左上。min/max 照常钳制（拉伸被钳制时
 * 按 left/top 对齐）。 */
function layoutPositioned(app, child, anchor, env) {
  const p = child.props, m = margin4(p);
  const stretchW = p.left !== undefined && p.right !== undefined;
  const stretchH = p.top !== undefined && p.bottom !== undefined;
  const availW = Math.max(0, anchor.w
    - (stretchW ? p.left + p.right : (p.left ?? p.right ?? 0)) - m.l - m.r);
  const availH = Math.max(0, anchor.h
    - (stretchH ? p.top + p.bottom : (p.top ?? p.bottom ?? 0)) - m.t - m.b);
  const nat = measure(app, child, availW, availH);
  let w = stretchW ? availW : nat.w;
  let h = stretchH ? availH : nat.h;
  w = Math.max(0, clampSize(w, p.minWidth, p.maxWidth));
  h = Math.max(0, clampSize(h, p.minHeight, p.maxHeight));
  const x = p.left !== undefined ? anchor.x + p.left + m.l
    : p.right !== undefined ? anchor.x + anchor.w - p.right - m.r - w
    : anchor.x + m.l;
  const y = p.top !== undefined ? anchor.y + p.top + m.t
    : p.bottom !== undefined ? anchor.y + anchor.h - p.bottom - m.b - h
    : anchor.y + m.t;
  layout(app, child, x, y, w, h, env);
}

/* ScrollView 布局：先按 Column 语义量内容总高（子节点固有高度之和
 * + margin + gap + padding），再把子节点布局在「内容坐标系」里，
 * 整体上移 scrollY。子节点 rect 因此是屏幕坐标（已含滚动偏移），
 * 命中测试只要先过 ScrollView 自己的 rect（视口），滚出去的部分
 * 自然点不到、滚进来的点得准，不需要额外偏移换算。
 * 内容比容器矮时按容器高布局，justify 的空余分配照常生效；
 * 内容更高时 free=0，justify 无空余可分（不报错，文档写明）。
 * 每次布局都钳制 scrollY：resize 变高、内容变短都不会滚过头。 */
function layoutScrollView(app, node, x, y, w, h, env) {
  const p = node.props, pad = pad4(p), gap = p.gap || 0;
  const innerW = Math.max(0, w - pad.l - pad.r);
  let contentH = pad.t + pad.b, flowSeen = 0;
  node.children.forEach((child) => {
    if (isOutOfFlow(child)) return; /* 浮层不计入内容高 */
    const m = margin4(child.props);
    const cs = measure(app, child, Math.max(0, innerW - m.l - m.r), Infinity);
    contentH += cs.h + m.t + m.b + (flowSeen++ > 0 ? gap : 0);
  });
  node._contentH = contentH;
  if (p.scrollTop === undefined) {
    node.state.scrollY = Math.max(0, Math.min(node.state.scrollY || 0, maxScrollOf(node)));
  }
  const scrollY = scrollYOf(node);
  node._scrollY = scrollY;
  /* ScrollView 是定位边界：内部 absolute 相对内容盒（随滚动、被视口
   * 裁剪），不逃到外层定位祖先；fixed 仍相对根、不跟滚 */
  const contentEnv = {
    anchor: { x, y: y - scrollY, w, h: contentH },
    root: env ? env.root : node.rect
  };
  layoutFlex(app, node, x, y - scrollY, w, Math.max(h, contentH), contentEnv);
}

/* Column / Row / View / Fragment / ScrollView 内容的 Flex 布局。
 * 注意 ScrollView 调进来时 y/h 是内容坐标系，node.rect 已是视口，
 * 这里不碰 rect。 */
function layoutFlex(app, node, x, y, w, h, env) {
  const p = node.props;
  const isRow = node.type === 'Row';
  const pad = pad4(p), gap = p.gap || 0;
  const innerX = x + pad.l, innerY = y + pad.t;
  const innerW = Math.max(0, w - pad.l - pad.r), innerH = Math.max(0, h - pad.t - pad.b);
  const innerMain = isRow ? innerW : innerH;
  const innerCross = isRow ? innerH : innerW;
  const kidSizes = measureKids(app, node, innerW, innerH, isRow, gap);
  /* 流内子节点走 flex；absolute/fixed 在下面单独定位，不占位 */
  const kids = node.children
    .map((child, idx) => ({ child, idx }))
    .filter(({ child }) => !isOutOfFlow(child))
    .map(({ child, idx }) => {
    const m = margin4(child.props);
    const nat = kidSizes[idx];
    return {
      child, m, nat,
      grow: child.props.flexGrow || 0,
      shrink: child.props.flexShrink || 0,
      baseMain: isRow ? nat.w : nat.h,
      mainMargin: isRow ? m.l + m.r : m.t + m.b,
      mainMarginStart: isRow ? m.l : m.t,
      crossMargin: isRow ? m.t + m.b : m.l + m.r,
      crossMarginStart: isRow ? m.t : m.l
    };
  });
  const totalGrow = kids.reduce((s, k) => s + k.grow, 0);
  const naturalMain = kids.reduce((s, k) => s + k.baseMain + k.mainMargin, 0)
    + gap * Math.max(0, kids.length - 1);
  const free = innerMain - naturalMain;
  const mainSizes = kids.map(k => k.baseMain);
  if (free > 0 && totalGrow > 0) {
    kids.forEach((k, idx) => {
      if (k.grow > 0) mainSizes[idx] = k.baseMain + free * (k.grow / totalGrow);
    });
  } else if (free < 0) {
    /* flexShrink：按 shrink × 基础尺寸比例压缩，min 尺寸为下限，
     * 压到下限的节点退出后，剩余缺口再分配给还能压的节点 */
    const floors = kids.map(k => (isRow ? k.child.props.minWidth : k.child.props.minHeight) ?? 0);
    let deficit = -free;
    while (deficit > 0.001) {
      const active = kids.map((k, idx) => idx)
        .filter(idx => kids[idx].shrink > 0 && mainSizes[idx] > floors[idx] + 0.001);
      if (!active.length) break;
      const scaledSum = active.reduce((s, idx) => s + kids[idx].shrink * kids[idx].baseMain, 0);
      if (scaledSum <= 0) break;
      let consumed = 0;
      for (const idx of active) {
        const want = deficit * (kids[idx].shrink * kids[idx].baseMain) / scaledSum;
        const actual = Math.min(want, mainSizes[idx] - floors[idx]);
        mainSizes[idx] -= actual;
        consumed += actual;
      }
      if (consumed <= 0.001) break;
      deficit -= consumed;
    }
  }
  let cursor = 0, extraGap = 0;
  if (totalGrow === 0 && free > 0) {
    const jc = p.justifyContent;
    if (jc === 'center') cursor = free / 2;
    else if (jc === 'end') cursor = free;
    else if (jc === 'space-between' && kids.length > 1) extraGap = free / (kids.length - 1);
    else if (jc === 'space-around' && kids.length) { extraGap = free / kids.length; cursor = extraGap / 2; }
    else if (jc === 'space-evenly' && kids.length) { extraGap = free / (kids.length + 1); cursor = extraGap; }
  }
  kids.forEach((k, idx) => {
    let mainSize = mainSizes[idx];
    let crossSize = isRow ? k.nat.h : k.nat.w;
    const align = k.child.props.alignSelf || p.alignItems || 'stretch';
    const crossExplicit = isRow ? k.child.props.h !== undefined : k.child.props.w !== undefined;
    if (align === 'stretch' && !crossExplicit) crossSize = innerCross - k.crossMargin;
    if (isRow) {
      mainSize = clampSize(mainSize, k.child.props.minWidth, k.child.props.maxWidth);
      crossSize = clampSize(crossSize, k.child.props.minHeight, k.child.props.maxHeight);
    } else {
      mainSize = clampSize(mainSize, k.child.props.minHeight, k.child.props.maxHeight);
      crossSize = clampSize(crossSize, k.child.props.minWidth, k.child.props.maxWidth);
    }
    mainSize = Math.max(0, mainSize);
    crossSize = Math.max(0, crossSize);
    const outerCross = crossSize + k.crossMargin;
    let crossPos = k.crossMarginStart;
    if (align === 'center') crossPos = (innerCross - outerCross) / 2 + k.crossMarginStart;
    else if (align === 'end') crossPos = innerCross - outerCross + k.crossMarginStart;
    const mainPos = cursor + k.mainMarginStart;
    if (isRow) layout(app, k.child, innerX + mainPos, innerY + crossPos, mainSize, crossSize, env);
    else layout(app, k.child, innerX + crossPos, innerY + mainPos, crossSize, mainSize, env);
    cursor += mainSize + k.mainMargin + gap + extraGap;
  });
  /* 脱离流的子节点：absolute 相对 env.anchor，fixed 相对根 */
  const ownEnv = env || { anchor: node.rect, root: node.rect };
  for (const child of node.children) {
    if (!isOutOfFlow(child)) continue;
    layoutPositioned(app, child,
      child.props.position === 'fixed' ? ownEnv.root : ownEnv.anchor, ownEnv);
  }
}

/* ---------------- 绘制 ---------------- */
const imageCache = new Map();
const liveApps = new Set();
/* Image src：URL 字符串 / Blob（object URL）/ ImageBitmap。
 * onLoad/onError 按节点注册、只回调一次；失败画破图占位不静默。 */
function loadImage(src, node) {
  let entry = imageCache.get(src);
  if (!entry) {
    entry = { img: null, loaded: false, error: false, waiters: [] };
    imageCache.set(src, entry);
    const done = (ok) => {
      entry.loaded = ok; entry.error = !ok;
      entry.waiters.splice(0).forEach(w => {
        const fn = ok ? w.onLoad : w.onError;
        if (typeof fn === 'function') fn();
      });
      liveApps.forEach(a => a.repaint());
    };
    entry._done = done;
    if (src && typeof src === 'object' && typeof src.width === 'number'
        && typeof src.slice !== 'function') {
      entry.img = src; /* ImageBitmap / 已解码图片对象 */
      entry.loaded = true;
    } else if (typeof document !== 'undefined') {
      /* 注意：库内 Image 是内置组件，遮蔽了全局 Image 构造器，
       * 回退时必须走 globalThis.Image 并排除组件本身 */
      const ImgCtor = (document.defaultView && document.defaultView.Image)
        || (typeof globalThis !== 'undefined' && globalThis.Image
          && globalThis.Image !== Image ? globalThis.Image : null);
      if (!ImgCtor) {
        entry.error = true;
      } else {
        const img = new ImgCtor();
        img.onload = () => done(true);
        img.onerror = () => done(false);
        img.src = (src && typeof src === 'object' && typeof URL !== 'undefined'
          && URL.createObjectURL) ? URL.createObjectURL(src) : src;
        entry.img = img;
      }
    } else {
      entry.error = true;
    }
  }
  if (node && (node.props.onLoad || node.props.onError)) {
    const wkey = node.path;
    if (entry.loaded || entry.error) {
      if (!entry._notified) entry._notified = new Set();
      if (!entry._notified.has(wkey)) {
        entry._notified.add(wkey);
        const fn = entry.loaded ? node.props.onLoad : node.props.onError;
        if (typeof fn === 'function') queueMicrotask(() => fn());
      }
    } else if (!entry.waiters.some(w => w.path === wkey)) {
      entry.waiters.push({ path: wkey, onLoad: node.props.onLoad, onError: node.props.onError });
    }
  }
  return entry;
}

function rr(ctx, x, y, w, h, r) {
  r = Math.max(0, Math.min(r || 0, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function colorOf(app, v, fallback) {
  if (v === undefined || v === null) return fallback;
  if (typeof v === 'string' && app.palette[v]) return app.palette[v];
  return v;
}
/* 背景填充：纯色/token 直接返回颜色；渐变字符串按矩形建 CanvasGradient。
 * repeating 用色标周期平铺（把色标复制到覆盖全程）。 */
function fillStyleFor(app, v, r, fallback) {
  if (typeof v !== 'string' || !v.includes('gradient(')) return colorOf(app, v, fallback);
  const g = parseGradient(v);
  if (!g || g.error) return colorOf(app, fallback, fallback);
  const ctx = app.ctx;
  const rad = (g.angle - 90) * Math.PI / 180;
  const dx = Math.cos(rad), dy = Math.sin(rad);
  const len = Math.abs(r.w * dx) + Math.abs(r.h * dy) || 1;
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  const grad = ctx.createLinearGradient(cx - dx * len / 2, cy - dy * len / 2,
    cx + dx * len / 2, cy + dy * len / 2);
  const stops = g.stops.map(st => ({
    color: colorOf(app, st.color, st.color),
    pos: st.pos === null ? null : (st.pos.unit === 'px' ? st.pos.v / len : st.pos.v / 100)
  }));
  /* 无位置色标在首尾/相邻有位置之间均分 */
  stops.forEach((st, i) => {
    if (st.pos !== null) return;
    if (i === 0) st.pos = 0;
    else if (i === stops.length - 1) st.pos = 1;
    else {
      let j = i;
      while (j < stops.length && stops[j].pos === null) j++;
      const from = stops[i - 1].pos, to = j < stops.length ? stops[j].pos : 1;
      st.pos = from + (to - from) * (1 / (j - i + 1));
    }
  });
  if (g.repeating) {
    const period = stops[stops.length - 1].pos - stops[0].pos;
    if (period > 0 && period < 1) {
      const base = [...stops];
      for (let k = 1; stops[0].pos + k * period < 1; k++) {
        base.forEach(st => stops.push({ color: st.color, pos: st.pos + k * period }));
      }
      stops.sort((a, b) => a.pos - b.pos);
    }
  }
  stops.forEach(st => {
    try { grad.addColorStop(Math.max(0, Math.min(1, st.pos)), st.color); } catch (_) {}
  });
  return grad;
}

function paint(app, node) {
  /* fixed 逃逸祖先 clip/offset/opacity 与滚动：先收集，整棵树画完
   * 后在根层按 (zIndex, 出现顺序) 统一画（见 frame）。fixed 内部
   * 的 fixed 随父一起画（_paintingFixed 时不再收集），父的 clip
   * 对它照常生效。 */
  if (node.props.position === 'fixed' && !app._paintingFixed) {
    app._fixedQueue.push(node);
    return;
  }
  const ctx = app.ctx, C = app.palette, p = node.props, r = node.rect;
  /* 绘制绑定：offset/opacity/rotate/scale 可绑 AnimatedValue，
   * paint 时 peek 取值——动画帧只重绘，不重展开、不重布局。 */
  const alpha = paintValue(p.opacity, undefined);
  const offX = paintValue(p.offsetX, 0), offY = paintValue(p.offsetY, 0);
  const rotate = paintValue(p.rotate, 0);
  const scaleX = paintValue(p.scaleX, paintValue(p.scale, 1));
  const scaleY = paintValue(p.scaleY, paintValue(p.scale, 1));
  const hasTransform = !!(offX || offY || rotate || scaleX !== 1 || scaleY !== 1);
  if (alpha !== undefined || hasTransform) {
    ctx.save();
    if (alpha !== undefined) ctx.globalAlpha *= Math.max(0, Math.min(1, alpha));
    if (offX || offY) ctx.translate(offX, offY);
    if (rotate || scaleX !== 1 || scaleY !== 1) {
      ctx.translate(r.x + r.w / 2, r.y + r.h / 2);
      if (rotate) ctx.rotate(rotate * Math.PI / 180);
      if (scaleX !== 1 || scaleY !== 1) ctx.scale(scaleX, scaleY);
      ctx.translate(-(r.x + r.w / 2), -(r.y + r.h / 2));
    }
  }
  switch (node.type) {
    case 'Navigator': {
      if (p.bg !== undefined) {
        rr(ctx, r.x, r.y, r.w, r.h, p.radius || 0);
        ctx.fillStyle = fillStyleFor(app, p.bg, r, C.bg);
        ctx.fill();
      }
      ctx.save();
      rr(ctx, r.x, r.y, r.w, r.h, p.radius || 0); ctx.clip();
      const tr = node._navState && node._navState.transition;
      if (tr && node.children.length === 2) {
        const t = Math.max(0, Math.min(1, (performance.now() - tr.start) / tr.duration));
        const e = EASINGS.easeOut(t);
        const [fromPage, toPage] = node.children;
        ctx.save();
        if (tr.type === 'fade') ctx.globalAlpha *= 1 - e;
        else ctx.translate(tr.dir > 0 ? -e * r.w * 0.3 : -(1 - e) * r.w * 0.3, 0);
        paint(app, fromPage);
        ctx.restore();
        ctx.save();
        if (tr.type === 'fade') ctx.globalAlpha *= e;
        else ctx.translate(tr.dir > 0 ? (1 - e) * r.w : -(1 - e) * r.w, 0);
        paint(app, toPage);
        ctx.restore();
      } else {
        node.children.forEach(c => paint(app, c));
      }
      ctx.restore();
      break;
    }
    case 'Column': case 'Row': case 'View': case 'Fragment': {
      /* 顺序：shadow+background（不被自己的 clip 裁）→ 子节点
       * （clip 时裁到圆角矩形，嵌套 clip 叠加；absolute 子节点也
       * 被裁，fixed 逃逸）→ border 画在子节点之上 */
      if (p.bg !== undefined) {
        if (p.shadow) { ctx.save(); ctx.shadowColor = C.shadow; ctx.shadowBlur = 18; ctx.shadowOffsetY = 6; }
        rr(ctx, r.x, r.y, r.w, r.h, p.radius || 0);
        ctx.fillStyle = fillStyleFor(app, p.bg, r, C.card);
        ctx.fill();
        if (p.shadow) ctx.restore();
      }
      if (p.clip) {
        ctx.save();
        rr(ctx, r.x, r.y, r.w, r.h, p.radius || 0);
        ctx.clip();
      }
      sortedChildren(node).forEach(c => paint(app, c));
      if (p.clip) ctx.restore();
      if (p.border && p.borderWidth !== 0) {
        rr(ctx, r.x + .5, r.y + .5, r.w - 1, r.h - 1, p.radius || 0);
        ctx.strokeStyle = colorOf(app, p.border === true ? 'line' : p.border, C.line);
        ctx.lineWidth = p.borderWidth ?? 1;
        ctx.stroke();
        ctx.lineWidth = 1;
      }
      break;
    }
    case 'Text': {
      ctx.font = fontOf(p);
      ctx.fillStyle = colorOf(app, p.color, C.ink);
      ctx.textBaseline = 'middle';
      const lh = p.lineHeight || Math.round((p.size || 15) * 1.45);
      const lines = node._lines || [String(p.text ?? '')];
      /* 选字高亮（selectable Text）：按行画选区矩形，文字画在其上 */
      const selRange = selectionRangeFor(app, node);
      if (selRange) {
        const starts = node._lineStarts || lineStartsOf(String(p.text ?? ''), lines);
        ctx.fillStyle = 'rgba(255,122,69,0.35)';
        lines.forEach((raw, idx) => {
          const ls = starts[idx], le = ls + raw.length;
          const a = Math.max(selRange[0], ls), b = Math.min(selRange[1], le);
          if (b <= a) return;
          let tx = r.x;
          const tw = textWidth(app, raw);
          if (p.align === 'center') tx = r.x + (r.w - tw) / 2;
          else if (p.align === 'right') tx = r.x + r.w - tw;
          const x1 = tx + textWidth(app, raw.slice(0, a - ls));
          const x2 = tx + textWidth(app, raw.slice(0, b - ls));
          ctx.fillRect(x1, r.y + lh * idx + 2, Math.max(2, x2 - x1), lh - 4);
        });
        ctx.fillStyle = colorOf(app, p.color, C.ink);
      }
      lines.forEach((raw, idx) => {
        const line = (!p.wrap && textWidth(app, raw) > r.w) ? ellipsize(app, raw, p, r.w) : raw;
        let tx = r.x;
        const tw = textWidth(app, line);
        if (p.align === 'center') tx = r.x + (r.w - tw) / 2;
        else if (p.align === 'right' || p.align === 'end') tx = r.x + r.w - tw;
        ctx.fillText(line, tx, r.y + lh * idx + lh / 2);
        if (p.strike) {
          ctx.strokeStyle = colorOf(app, p.color, C.ink);
          ctx.beginPath();
          ctx.moveTo(tx, r.y + lh * idx + lh / 2);
          ctx.lineTo(tx + tw, r.y + lh * idx + lh / 2);
          ctx.stroke();
        }
      });
      break;
    }
    case 'Paw': {
      const cx = r.x + r.w / 2, cy = r.y + r.h / 2, s = Math.min(r.w, r.h);
      const g = ctx.createLinearGradient(r.x, r.y, r.x + s, r.y + s);
      g.addColorStop(0, C.accent2); g.addColorStop(1, C.accent);
      rr(ctx, r.x, r.y, r.w, r.h, s * 0.32); ctx.fillStyle = g; ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.95)';
      ctx.beginPath(); ctx.ellipse(cx, cy + s * 0.13, s * 0.17, s * 0.135, 0, 0, Math.PI * 2); ctx.fill();
      [[-0.24,-0.08],[-0.085,-0.20],[0.085,-0.20],[0.24,-0.08]].forEach(([dx, dy]) => {
        ctx.beginPath();
        ctx.ellipse(cx + dx * s, cy + dy * s, s * 0.075, s * 0.10, dx * 1.2, 0, Math.PI * 2);
        ctx.fill();
      });
      break;
    }
    case 'Button': {
      const pressed = !p.disabled && app.ui.pressedPath === node.path;
      const hover = app.ui.hoverPath === node.path;
      ctx.save();
      if (pressed) {
        ctx.translate(r.x + r.w / 2, r.y + r.h / 2); ctx.scale(0.96, 0.96);
        ctx.translate(-(r.x + r.w / 2), -(r.y + r.h / 2));
      }
      const ghost = p.variant === 'ghost';
      const radius = p.radius !== undefined ? p.radius : r.h / 2;
      if (!ghost) {
        const base = colorOf(app, p.background || p.bg, C.accent);
        if (p.background || p.bg) {
          rr(ctx, r.x, r.y, r.w, r.h, radius); ctx.fillStyle = base; ctx.fill();
        } else {
          const g = ctx.createLinearGradient(r.x, r.y, r.x, r.y + r.h);
          g.addColorStop(0, hover ? C.accent2 : C.accent); g.addColorStop(1, C.accent);
          ctx.save(); ctx.shadowColor = C.shadow; ctx.shadowBlur = pressed ? 4 : 12; ctx.shadowOffsetY = pressed ? 2 : 5;
          rr(ctx, r.x, r.y, r.w, r.h, radius); ctx.fillStyle = g; ctx.fill(); ctx.restore();
        }
      } else {
        rr(ctx, r.x, r.y, r.w, r.h, radius);
        ctx.fillStyle = colorOf(app, p.background || p.bg, hover ? C.rowHover : C.chip); ctx.fill();
        rr(ctx, r.x + .5, r.y + .5, r.w - 1, r.h - 1, radius); ctx.strokeStyle = C.line; ctx.stroke();
      }
      if (p.disabled) ctx.globalAlpha *= 0.45;
      ctx.font = fontOf({ size: p.size || 15, weight: 600 });
      ctx.fillStyle = colorOf(app, p.color, ghost ? C.ink : C.accentInk);
      ctx.textBaseline = 'middle';
      const label = ellipsize(app, p.text || '', { size: p.size || 15, weight: 600 }, r.w - 16);
      ctx.fillText(label, r.x + (r.w - textWidth(app, label)) / 2, r.y + r.h / 2 + 1);
      ctx.restore();
      break;
    }
    case 'Input': {
      const focused = app.ui.focusedPath === node.path;
      let dx = 0;
      if (node.state.shakeUntil && performance.now() < node.state.shakeUntil) {
        dx = Math.sin(performance.now() / 28) * 5;
      }
      const x = r.x + dx;
      rr(ctx, x, r.y, r.w, r.h, p.radius !== undefined ? p.radius : 14);
      ctx.fillStyle = colorOf(app, p.background || p.bg, C.card); ctx.fill();
      rr(ctx, x + .5, r.y + .5, r.w - 1, r.h - 1, p.radius !== undefined ? p.radius : 14);
      ctx.strokeStyle = focused ? C.accent : C.line;
      ctx.lineWidth = focused ? 2 : 1; ctx.stroke(); ctx.lineWidth = 1;
      const value = inputValue(node);
      const padX = p.padX ?? 16, textW = Math.max(0, r.w - padX * 2);
      ctx.font = fontOf({ size: p.size || 16 });
      ctx.textBaseline = 'middle';
      ctx.save();
      rr(ctx, x + 2, r.y + 2, r.w - 4, r.h - 4, 12); ctx.clip();
      if (!value) {
        ctx.fillStyle = C.faint;
        ctx.fillText(p.placeholder || '', x + padX, r.y + r.h / 2 + 1);
      } else {
        const caret = focused ? app.ui.caret : value.length;
        const caretW = textWidth(app, value.slice(0, caret));
        const shift = Math.max(0, caretW - textW + 8);
        const tx = x + padX - shift;
        if (focused && app.ui.selStart !== app.ui.selEnd) {
          const a = textWidth(app, value.slice(0, app.ui.selStart));
          const b = textWidth(app, value.slice(0, app.ui.selEnd));
          ctx.fillStyle = 'rgba(255,122,69,0.30)';
          ctx.fillRect(tx + a, r.y + 9, b - a, r.h - 18);
        }
        ctx.fillStyle = colorOf(app, p.color, C.ink);
        ctx.fillText(value, tx, r.y + r.h / 2 + 1);
        if (focused && app.ui.composing) {
          ctx.strokeStyle = C.accent; ctx.beginPath();
          ctx.moveTo(tx, r.y + r.h - 11);
          ctx.lineTo(tx + textWidth(app, value), r.y + r.h - 11); ctx.stroke();
        }
        if (focused && app.ui.selStart === app.ui.selEnd && (performance.now() % 1060) < 560) {
          ctx.fillStyle = C.accent;
          ctx.fillRect(tx + caretW, r.y + 11, 2, r.h - 22);
        }
      }
      if (focused && !value && (performance.now() % 1060) < 560) {
        ctx.fillStyle = C.accent;
        ctx.fillRect(x + padX, r.y + 11, 2, r.h - 22);
      }
      ctx.restore();
      break;
    }
    case 'Switch': {
      const t = node.state.switchT || 0;
      rr(ctx, r.x, r.y, r.w, r.h, r.h / 2);
      ctx.fillStyle = mixColor('#ecd9c0', '#ff7a45', t); ctx.fill();
      const knobX = r.x + 3 + t * (r.w - r.h);
      ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.18)'; ctx.shadowBlur = 5; ctx.shadowOffsetY = 2;
      ctx.beginPath(); ctx.arc(knobX + (r.h - 6) / 2, r.y + r.h / 2, (r.h - 6) / 2, 0, Math.PI * 2);
      ctx.fillStyle = '#fff'; ctx.fill(); ctx.restore();
      break;
    }
    case 'Slider': {
      const min = p.min ?? 0, max = p.max ?? 100;
      const v = sliderValue(node);
      const t = max === min ? 0 : Math.max(0, Math.min(1, (v - min) / (max - min)));
      const cy = r.y + r.h / 2, trackX = r.x + 12, trackW = Math.max(0, r.w - 24);
      rr(ctx, trackX, cy - 3, trackW, 6, 3); ctx.fillStyle = C.track; ctx.fill();
      if (trackW * t > 0) { rr(ctx, trackX, cy - 3, trackW * t, 6, 3); ctx.fillStyle = C.accent; ctx.fill(); }
      const kx = trackX + trackW * t;
      ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.20)'; ctx.shadowBlur = 6; ctx.shadowOffsetY = 2;
      ctx.beginPath(); ctx.arc(kx, cy, app.ui.pressedPath === node.path ? 13 : 11, 0, Math.PI * 2);
      ctx.fillStyle = '#fff'; ctx.fill(); ctx.restore();
      ctx.beginPath(); ctx.arc(kx, cy, 4.5, 0, Math.PI * 2); ctx.fillStyle = C.accent; ctx.fill();
      break;
    }
    case 'Image': {
      const radius = p.radius || 0;
      rr(ctx, r.x, r.y, r.w, r.h, radius);
      ctx.fillStyle = colorOf(app, p.background || p.bg, C.chip); ctx.fill();
      const entry = p.src ? loadImage(p.src, node) : null;
      if (entry && entry.loaded && entry.img) {
        const img = entry.img;
        ctx.save();
        rr(ctx, r.x, r.y, r.w, r.h, radius); ctx.clip();
        const fit = p.fit || 'cover';
        const scale = fit === 'contain'
          ? Math.min(r.w / (img.naturalWidth || img.width), r.h / (img.naturalHeight || img.height))
          : Math.max(r.w / (img.naturalWidth || img.width), r.h / (img.naturalHeight || img.height));
        const dw = fit === 'fill' ? r.w : (img.naturalWidth || img.width) * scale;
        const dh = fit === 'fill' ? r.h : (img.naturalHeight || img.height) * scale;
        ctx.drawImage(img, r.x + (r.w - dw) / 2, r.y + (r.h - dh) / 2, dw, dh);
        ctx.restore();
      } else if (entry && entry.error) {
        /* 加载失败不静默：破图占位 + onError 回调 */
        ctx.strokeStyle = C.faint;
        ctx.beginPath();
        ctx.moveTo(r.x + 8, r.y + 8); ctx.lineTo(r.x + r.w - 8, r.y + r.h - 8);
        ctx.moveTo(r.x + r.w - 8, r.y + 8); ctx.lineTo(r.x + 8, r.y + r.h - 8);
        ctx.stroke();
        if (r.w >= 72 && r.h >= 36) {
          ctx.font = fontOf({ size: 11 });
          ctx.fillStyle = C.sub;
          ctx.textBaseline = 'middle';
          const msg = '图片加载失败';
          ctx.fillText(msg, r.x + (r.w - textWidth(app, msg)) / 2, r.y + r.h / 2);
        }
      }
      break;
    }
    case 'ScrollList': paintList(app, node); break;
    case 'ScrollView': paintScrollView(app, node); break;
    default: break;
  }
  if (alpha !== undefined || hasTransform) ctx.restore();
}
function inputValue(node) {
  return node.props.value !== undefined ? String(node.props.value ?? '') : (node.state.value || '');
}
function sliderValue(node) {
  return node.props.value !== undefined ? Number(node.props.value) : (node.state.value ?? node.props.min ?? 0);
}
function switchChecked(node) {
  return node.props.checked !== undefined ? !!node.props.checked : !!node.state.checked;
}

/* ---------------- 文字选中（v1.4.0） ----------------
 * <Text selectable> opt-in（默认不可选，不抢点击/滚动）。
 * 选区跨 selectable Text 节点（按展开顺序），锚点/焦点是
 * { path, offset }。手势规则：
 * - 鼠标/笔：在 selectable 文字上拖拽选字，抑制滚动拖拽与 click；
 * - 触摸：拖拽照常滚动列表，长按 selectable 文字进入选字（选词），
 *   之后拖动扩选，松手保留选区；长按选字优先于祖先 onLongPress；
 * - 点空白/点不可选区域清选区；Ctrl/Cmd+C 复制（无 Input 聚焦时）。
 * app.getSelectionText() / app.copySelection() / app.clearSelection()。 */
function selectionRangeFor(app, node) {
  const sel = app._selection;
  if (!sel || !sel.anchor || !sel.focus) return null;
  const order = app._selectables || [];
  const ai = order.findIndex(n => n.path === sel.anchor.path);
  const fi = order.findIndex(n => n.path === sel.focus.path);
  const ni = order.findIndex(n => n.path === node.path);
  if (ai < 0 || fi < 0 || ni < 0) return null;
  const [lo, hi] = (ai < fi || (ai === fi && sel.anchor.offset <= sel.focus.offset))
    ? [{ i: ai, o: sel.anchor.offset }, { i: fi, o: sel.focus.offset }]
    : [{ i: fi, o: sel.focus.offset }, { i: ai, o: sel.anchor.offset }];
  if (ni < lo.i || ni > hi.i) return null;
  const len = String(node.props.text ?? '').length;
  return [ni === lo.i ? lo.o : 0, ni === hi.i ? hi.o : len];
}
function selectionTextOf(app) {
  const sel = app._selection;
  if (!sel || !sel.anchor || !sel.focus) return '';
  const parts = [];
  for (const node of (app._selectables || [])) {
    const range = selectionRangeFor(app, node);
    if (range && range[1] > range[0]) {
      parts.push(String(node.props.text ?? '').slice(range[0], range[1]));
    }
  }
  return parts.join('\n');
}
function charOffsetAt(app, node, x, y) {
  const p = node.props, r = node.rect, ctx = app.ctx;
  const lh = p.lineHeight || Math.round((p.size || 15) * 1.45);
  const lines = node._lines || [String(p.text ?? '')];
  const starts = node._lineStarts || lineStartsOf(String(p.text ?? ''), lines);
  let idx = Math.floor((y - r.y) / lh);
  idx = Math.max(0, Math.min(lines.length - 1, idx));
  const raw = lines[idx];
  ctx.font = fontOf(p);
  let tx = r.x;
  const tw = textWidth(app, raw);
  if (p.align === 'center') tx = r.x + (r.w - tw) / 2;
  else if (p.align === 'right') tx = r.x + r.w - tw;
  let lo = 0, hi = raw.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const wMid = textWidth(app, raw.slice(0, mid));
    const wNext = textWidth(app, raw.slice(0, mid + 1));
    if (x < tx + (wMid + wNext) / 2) hi = mid; else lo = mid + 1;
  }
  return starts[idx] + lo;
}
function paintList(app, node) {
  const ctx = app.ctx, C = app.palette, p = node.props, r = node.rect;
  const radius = p.radius !== undefined ? p.radius : 18;
  if (p.bg !== undefined || p.background !== undefined || p.border !== false) {
    rr(ctx, r.x, r.y, r.w, r.h, radius);
    ctx.fillStyle = fillStyleFor(app, p.background || p.bg, r, C.card); ctx.fill();
  }
  if (p.border !== false && p.borderWidth !== 0) {
    rr(ctx, r.x + .5, r.y + .5, r.w - 1, r.h - 1, radius);
    ctx.strokeStyle = C.line;
    ctx.lineWidth = p.borderWidth ?? 1;
    ctx.stroke();
    ctx.lineWidth = 1;
  }
  const rows = node.children;
  const variable = p.estimatedRowHeight !== undefined;
  /* 变高行虚拟化（v1.4.0）：estimatedRowHeight 先估总高，未测行用
   * 估算、可见行实测后修正缓存（按行 key + 列表宽）；实测与估算
   * 差值若发生在视口上方，同步修正 scrollY 锚定内容不跳。
   * 等高模式 rowHeight 行为不变。两种都只布局/绘制可见行。 */
  let heights, offsets, contentH;
  if (variable) {
    const keysSig = rows.map(row => String(row.key ?? '')).join('|');
    if (node.state._rowKeysSig !== keysSig || node.state._rowWidth !== r.w) {
      node.state._rowKeysSig = keysSig;
      node.state._rowWidth = r.w;
      node.state._rowHeights = new Map();
    }
    const cache = node.state._rowHeights;
    heights = rows.map((row, idx) => {
      const key = row.key !== undefined ? row.key : idx;
      return cache.has(key) ? cache.get(key) : p.estimatedRowHeight;
    });
    offsets = new Array(rows.length + 1);
    offsets[0] = 0;
    for (let i = 0; i < rows.length; i++) offsets[i + 1] = offsets[i] + heights[i];
    contentH = offsets[rows.length];
    node._contentH = contentH;
  } else {
    const rh = p.rowHeight ?? 52;
    heights = rows.map(() => rh);
    offsets = rows.map((_, i) => i * rh).concat([rows.length * rh]);
    contentH = rows.length * rh;
    node._contentH = contentH;
  }
  if (p.scrollTop === undefined) {
    node.state.scrollY = Math.max(0, Math.min(node.state.scrollY || 0, maxScrollOf(node)));
  }
  let scrollY = scrollYOf(node);
  /* 二分找首个可见行 */
  let lo = 0, hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (offsets[mid + 1] <= scrollY) lo = mid + 1; else hi = mid;
  }
  const first = Math.min(lo, Math.max(0, rows.length - 1));
  node._visibleRows = [];
  ctx.save();
  rr(ctx, r.x + 1, r.y + 1, r.w - 2, r.h - 2, Math.max(0, radius - 1)); ctx.clip();
  let anchorAdjust = 0;
  for (let idx = first; idx < rows.length; idx++) {
    const rowTop = offsets[idx] + anchorAdjust;
    if (rowTop - scrollY > r.h) break;
    const row = rows[idx];
    const rm = margin4(row.props);
    const rowW = row.props.w !== undefined ? row.props.w : Math.max(0, r.w - rm.l - rm.r);
    let slotH = heights[idx];
    if (variable) {
      const measured = measure(app, row, rowW, Infinity).h + rm.t + rm.b;
      const actual = row.props.h !== undefined ? row.props.h + rm.t + rm.b : measured;
      if (Math.abs(actual - slotH) > 0.5) {
        const key = row.key !== undefined ? row.key : idx;
        node.state._rowHeights.set(key, actual);
        /* 修正发生在当前行：其后行整体平移；若修正行在锚点行之前
         * （first 行本身部分可见时不调，避免跳动），调 scrollY 锚定 */
        heights[idx] = actual;
        slotH = actual;
        node._contentH += actual - (offsets[idx + 1] - offsets[idx]);
      }
    }
    const ry = r.y + rowTop - scrollY;
    if (app.ui.hoverRowPath === row.path && row.props.bg === undefined && row.props.background === undefined) {
      ctx.fillStyle = C.rowHover;
      ctx.fillRect(r.x, ry, r.w, slotH);
    }
    layout(app, row, r.x + rm.l, ry + rm.t, rowW,
      Math.max(0, slotH - rm.t - rm.b),
      { anchor: { x: r.x, y: ry, w: r.w, h: slotH },
        root: app.root ? app.root.rect : r });
    node._visibleRows.push(row);
    paint(app, row);
    if (p.divider !== false && idx < rows.length - 1) {
      ctx.strokeStyle = C.line; ctx.beginPath();
      ctx.moveTo(r.x + 16, ry + slotH - .5); ctx.lineTo(r.x + r.w - 16, ry + slotH - .5); ctx.stroke();
    }
    /* 本行实测修正影响后续行位置 */
    anchorAdjust += slotH - (offsets[idx + 1] - offsets[idx]);
  }
  node._scrollY = scrollY;
  app.stats.visibleRows = node._visibleRows.length;
  ctx.restore();
  paintScrollbar(app, node);
}

/* 滚动条（两种滚动容器共用）：内容不超高或 scrollbar={false} 时不画。
 * thumb 几何存 node._thumb，指针层用它判断拖滚动条。 */
function paintScrollbar(app, node) {
  const ctx = app.ctx, C = app.palette, r = node.rect;
  const contentH = contentHeightOf(node);
  if (node.props.scrollbar === false || contentH <= r.h || r.h <= 0) {
    node._thumb = null;
    return;
  }
  const thumbH = Math.max(36, r.h * r.h / contentH);
  const thumbY = r.y + (r.h - thumbH) * (scrollYOf(node) / maxScrollOf(node));
  node._thumb = { x: r.x + r.w - 9, y: thumbY, w: 5, h: thumbH };
  rr(ctx, node._thumb.x, thumbY, 5, thumbH, 2.5);
  ctx.fillStyle = C.faint; ctx.globalAlpha = 0.65; ctx.fill(); ctx.globalAlpha = 1;
}

/* ScrollView 绘制：背景/边框按视口画，子节点裁剪在视口内
 * （圆角时按圆角裁），完全滚出视口的子节点跳过绘制。
 * 默认无背景无边框（和 View 一样），给了 background/border/radius 才画。 */
function paintScrollView(app, node) {
  const ctx = app.ctx, C = app.palette, p = node.props, r = node.rect;
  const radius = p.radius || 0;
  if (p.bg !== undefined) {
    if (p.shadow) { ctx.save(); ctx.shadowColor = C.shadow; ctx.shadowBlur = 18; ctx.shadowOffsetY = 6; }
    rr(ctx, r.x, r.y, r.w, r.h, radius);
    ctx.fillStyle = colorOf(app, p.bg, C.card);
    ctx.fill();
    if (p.shadow) ctx.restore();
  }
  ctx.save();
  rr(ctx, r.x, r.y, r.w, r.h, radius); ctx.clip();
  for (const child of sortedChildren(node)) {
    const cr = child.rect;
    /* 滚出视口的子节点跳过绘制；但带 fixed 后代的不能跳，
     * fixed 要逃逸到根层画（它自己的流内部分仍被这里裁掉） */
    if (!child._hasFixed
        && (cr.y + cr.h < r.y || cr.y > r.y + r.h || cr.x + cr.w < r.x || cr.x > r.x + r.w)) continue;
    paint(app, child);
  }
  ctx.restore();
  if (p.border && p.borderWidth !== 0) {
    rr(ctx, r.x + .5, r.y + .5, r.w - 1, r.h - 1, radius);
    ctx.strokeStyle = colorOf(app, p.border === true ? 'line' : p.border, C.line);
    ctx.lineWidth = p.borderWidth ?? 1;
    ctx.stroke();
    ctx.lineWidth = 1;
  }
  paintScrollbar(app, node);
}

/* ---------------- 命中测试与事件冒泡 ----------------
 * 命中顺序与绘制顺序严格逆序：同父兄弟按 (zIndex, 脱离流, 文档
 * 顺序) 后画的先命中，浮层挡住下层。fixed 在根层最先测（全局
 * z 序），命中即止。clip 容器：裁掉的部分点不到、也不挡下层
 * （圆角外同样不命中）；ScrollView/ScrollList 按视口裁。没有
 * clip 的容器，探出父框的子节点（absolute 角标、offset 偏移）
 * 照样点得到——画得出来就点得到。 */
function roundedContains(r, radius, x, y) {
  if (x < r.x || x > r.x + r.w || y < r.y || y > r.y + r.h) return false;
  const rad = Math.max(0, Math.min(radius || 0, r.w / 2, r.h / 2));
  if (!rad) return true;
  const cx = x < r.x + rad ? r.x + rad : x > r.x + r.w - rad ? r.x + r.w - rad : x;
  const cy = y < r.y + rad ? r.y + rad : y > r.y + r.h - rad ? r.y + r.h - rad : y;
  return (x - cx) * (x - cx) + (y - cy) * (y - cy) <= rad * rad;
}
function hitTest(node, x, y, path, ox, oy, inFixed) {
  /* fixed 子树由 hitTestTop 单独测（逃逸祖先 offset/clip/滚动）；
   * 已经在 fixed 子树里时，嵌套 fixed 随父一起测 */
  if (node.props.position === 'fixed' && !inFixed) return null;
  ox = (ox || 0) + paintValue(node.props.offsetX, 0);
  oy = (oy || 0) + paintValue(node.props.offsetY, 0);
  const r = node.rect;
  const shifted = { x: r.x + ox, y: r.y + oy, w: r.w, h: r.h };
  const inside = node.props.clip
    ? roundedContains(shifted, node.props.radius || 0, x, y)
    : (x >= shifted.x && x <= shifted.x + shifted.w
       && y >= shifted.y && y <= shifted.y + shifted.h);
  const myPath = [...path, node];
  if (node.type === 'Navigator') {
    if (!inside) return null;
    const top = node.children[node.children.length - 1];
    if (top) {
      const hit = hitTest(top, x, y, myPath, ox, oy, inFixed);
      if (hit) return hit;
    }
    return { node, path: myPath };
  }
  if (node.type === 'ScrollList') {
    if (!inside) return null;
    const rows = node._visibleRows || [];
    for (let k = rows.length - 1; k >= 0; k--) {
      const hit = hitTest(rows[k], x, y, myPath, ox, oy, inFixed);
      if (hit) return hit;
    }
    return { node, path: myPath };
  }
  /* 子节点先测（逆绘制序）。ScrollView/clip 的子节点只在视口/
   * 裁剪区内测；普通容器的子节点探出父框也测 */
  const gateChildren = node.type === 'ScrollView' || node.props.clip;
  if (!gateChildren || inside) {
    const kids = sortedChildren(node);
    for (let k = kids.length - 1; k >= 0; k--) {
      const hit = hitTest(kids[k], x, y, myPath, ox, oy, inFixed);
      if (hit) return hit;
    }
  }
  return inside ? { node, path: myPath } : null;
}
/* 收集整棵树的 fixed 节点（带祖先 path 供冒泡）。ScrollList 只
 * 进可见行——不可见行的 fixed rect 是过期的，不该命中。 */
function collectFixed(node, path, out) {
  const myPath = [...path, node];
  if (node.props.position === 'fixed') {
    out.push({ node, path: myPath });
    return; /* 嵌套 fixed 随父子树测，不再单独收集 */
  }
  const kids = node.type === 'ScrollList' ? (node._visibleRows || [])
    : node.type === 'Navigator' ? node.children.slice(-1) : node.children;
  kids.forEach(c => collectFixed(c, myPath, out));
}
function hitTestTop(app, x, y) {
  if (!app.root) return null;
  const fixed = [];
  collectFixed(app.root, [], fixed);
  fixed.sort((a, b) => (a.node.props.zIndex ?? 0) - (b.node.props.zIndex ?? 0));
  for (let k = fixed.length - 1; k >= 0; k--) {
    const hit = hitTest(fixed[k].node, x, y, fixed[k].path.slice(0, -1), 0, 0, true);
    if (hit) return hit;
  }
  return hitTest(app.root, x, y, [], 0, 0, false);
}
function dispatch(app, hit, handlerName, ev) {
  if (!hit) return;
  let stopped = false;
  ev.stopPropagation = () => { stopped = true; };
  ev.app = app;
  for (let k = hit.path.length - 1; k >= 0 && !stopped; k--) {
    const fn = hit.path[k].props[handlerName];
    if (typeof fn === 'function') {
      ev.node = hit.path[k];
      ev.currentTarget = hit.path[k];
      if (fn(ev) === true) break;
    }
  }
}

/* ---------------- createApp：把组件树挂到一块 canvas 上 ----------------
 * options: {
 *   dark: signal<boolean> | boolean,   // 深色主题（颜色逐帧插值过渡）
 *   onStats: ({fps, paints, visibleRows}) => void,
 *   background: 画布底色 token 或颜色，默认 'bg'
 * }
 * 返回 app：{ destroy(), repaint(), burst(x,y), stats, canvas }
 */
function createApp(canvas, rootInput, options) {
  options = options || {};
  for (const k of Object.keys(options)) {
    if (!['dark', 'theme', 'background', 'onStats'].includes(k)) {
      const suggestion = suggestName(k, ['dark', 'theme', 'background', 'onStats']);
      throw new Error('未知 option：createApp 的 options 里有 ' + k
        + '，只接受 dark / theme / background / onStats。'
        + (suggestion ? '是不是想写 ' + suggestion + '？' : ''));
    }
  }
  if (options.dark !== undefined && typeof options.dark !== 'boolean' && !isSignal(options.dark)) {
    throw new Error('option 传错了：createApp 的 dark 收到 ' + describeValue(options.dark)
      + '，只接受布尔值或 signal<boolean>。');
  }
  if (options.theme !== undefined && !['dark', 'light'].includes(options.theme)) {
    throw new Error('option 传错了：createApp 的 theme 收到 ' + describeValue(options.theme)
      + '，只接受 "dark" | "light"。');
  }
  if (options.background !== undefined
      && (typeof options.background !== 'string' || options.background === '')) {
    throw new Error('option 传错了：createApp 的 background 收到 ' + describeValue(options.background)
      + '，只接受颜色字符串（主题 token 或 CSS 颜色）。');
  }
  if (options.onStats !== undefined && typeof options.onStats !== 'function') {
    throw new Error('option 传错了：createApp 的 onStats 收到 ' + describeValue(options.onStats)
      + '，只接受函数。');
  }
  const ctx = canvas.getContext('2d');
  const app = {
    canvas, ctx, options,
    root: null,
    cssW: 0, cssH: 0,
    palette: { ...LIGHT },
    themeT: 0,
    ui: { hoverPath: null, pressedPath: null, hoverRowPath: null, focusedPath: null,
          caret: 0, selStart: 0, selEnd: 0, composing: false },
    stateStore: new Map(),
    hookStore: new Map(),
    stats: { fps: 60, paints: 0, visibleRows: 0, renders: 0, layouts: 0, textMeasures: 0, textCacheHits: 0 },
    particles: [],
    _switches: [], _scrollables: [],
    _frameCbs: new Map(), _tweens: new Set(), _renderGen: 0,
    _needsLayout: true, _needsPaint: true, _destroyed: false,
    _focusedNode: null, _dragging: null, _downHit: null, _downPos: null, _moved: false,
    _fixedQueue: [], _paintingFixed: false,
    _selectables: [], _selection: null, _selecting: null, _navStack: [], _navigators: new Map(),
    getSelectionText() { return selectionTextOf(app); },
    clearSelection() { app._selection = null; app.repaint(); },
    copySelection() {
      const text = selectionTextOf(app);
      if (!text) return Promise.resolve(false);
      if (typeof navigator !== 'undefined' && navigator.clipboard
          && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(text).then(() => true, () => false);
      }
      return Promise.resolve(false);
    },
    _activePointerId: null, _longPress: null, _longPressFired: false,
    _suppressContextMenuUntil: 0,
    repaint() { app._needsPaint = true; },
    relayout() { app._needsLayout = true; app._needsPaint = true; },
    getRoot() { return app.root; },
    burst(x, y) {
      for (let k = 0; k < 16; k++) {
        const a = Math.random() * Math.PI * 2, sp = 60 + Math.random() * 160;
        app.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 70,
          r: 2.5 + Math.random() * 3.5, life: 1,
          color: [app.palette.accent, app.palette.accent2, '#ffd9a0'][k % 3] });
      }
      app.repaint();
    },
    destroy() {
      if (app._destroyed) return;
      app._destroyed = true;
      liveApps.delete(app);
      if (app._disposeEffect) app._disposeEffect();
      if (app._raf) cancelAnimationFrame(app._raf);
      if (app._ro) app._ro.disconnect();
      cancelLongPress();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerCancel);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('contextmenu', onContextMenu);
      canvas.removeEventListener('wheel', onWheel);
      if (typeof document !== 'undefined' && document.removeEventListener) {
        document.removeEventListener('keydown', onCopyKey);
      }
      if (typeof window !== 'undefined' && window.removeEventListener) {
        window.removeEventListener('hashchange', onHashChange);
      }
      document.removeEventListener('selectionchange', onSelectionChange);
      if (app._hiddenInput && app._hiddenInput.parentNode && app._hiddenInput.parentNode.removeChild) {
        app._hiddenInput.parentNode.removeChild(app._hiddenInput);
      }
    }
  };
  liveApps.add(app);

  /* 隐藏 input：承接键盘与 IME，视觉不可见但必须能 focus（组词靠它），
   * 所以不能 display:none / inert，也不能 aria-hidden——aria-hidden 的元素
   * 获得焦点会被 Chrome 拦截并警告（焦点不能对辅助技术隐藏）。
   * 正确做法：它就是一个真输入框，给它可访问名称（聚焦时同步当前
   * Input 的 label/placeholder），tabIndex=-1 不进 Tab 序、只编程聚焦。 */
  const hidden = document.createElement('input');
  hidden.type = 'text';
  hidden.autocomplete = 'off';
  hidden.autocapitalize = 'off';
  hidden.spellcheck = false;
  hidden.setAttribute('aria-label', '文本输入');
  hidden.tabIndex = -1;
  Object.assign(hidden.style, {
    position: 'absolute', left: '0px', top: '0px', width: '120px', height: '32px',
    opacity: '0', pointerEvents: 'none', fontSize: '16px', border: '0', padding: '0'
  });
  const parent = canvas.parentNode;
  if (parent) {
    if (typeof getComputedStyle === 'function' && getComputedStyle(parent).position === 'static') {
      parent.style.position = 'relative';
    }
    parent.appendChild(hidden);
  }
  app._hiddenInput = hidden;
  /* canvas 本身没有语义树（已知限制）；至少给个默认名称，读屏浏览到时
   * 知道这是什么。用户自己设了 aria-label 或写了 fallback 文本就不覆盖。
   * 不加 role="application"（会劫持读屏按键）、不加 tabindex（不进 Tab 序）。 */
  if (typeof canvas.getAttribute === 'function' && typeof canvas.setAttribute === 'function'
      && !canvas.getAttribute('aria-label')
      && !(canvas.textContent && canvas.textContent.trim())) {
    canvas.setAttribute('aria-label', 'Canvas 应用界面');
  }
  if (!canvas.style.touchAction) canvas.style.touchAction = 'none';

  function isDark() {
    const d = options.dark;
    if (isSignal(d)) return !!d.get();
    if (typeof d === 'boolean') return d;
    return options.theme === 'dark';
  }
  function refreshPalette() {
    app.palette = {};
    for (const k in LIGHT) app.palette[k] = mixColor(LIGHT[k], DARK[k], app.themeT);
  }
  if (isDark()) { app.themeT = 1; refreshPalette(); }

  /* 渲染：signal 变化 -> 重新展开组件树（状态靠 path/key 保留） */
  let rendering = false, renderQueued = false;
  function renderNow() {
    if (rendering) { renderQueued = true; return; }
    rendering = true;
    app._renderGen++;
    try {
      app._switches = [];
      app._scrollables = [];
      app._selectables = [];
      app.stats.renders++;
      const vnode = typeof rootInput === 'function' ? jsx(rootInput, {}) : rootInput;
      app.root = expand(app, vnode, 'root')
        || makeNode(app, 'View', {}, [], 'root', undefined);
      if (app.root.props.position === 'absolute' || app.root.props.position === 'fixed') {
        throw new Error('prop 不生效：根节点 position="' + app.root.props.position
          + '" 不会生效——根节点强制撑满 canvas。浮层请挂在根节点的孩子里'
          + '（position="fixed" 相对根定位，遮罩/菜单/Toast 都这么挂）。');
      }
      /* 同步开关动画起点 */
      app._switches.forEach(sw => {
        if (sw.state.switchT === undefined) sw.state.switchT = switchChecked(sw) ? 1 : 0;
      });
      /* 输入框受控值同步回隐藏 input（不打断组词） */
      if (app._focusedNode && !app.ui.composing) {
        const fresh = findByPath(app.root, app.ui.focusedPath);
        if (fresh) {
          app._focusedNode = fresh;
          syncHiddenLabel(fresh);
          const v = inputValue(fresh);
          if (hidden.value !== v && document.activeElement === hidden) {
            const caret = Math.min(app.ui.caret, v.length);
            hidden.value = v;
            try { hidden.setSelectionRange(caret, caret); } catch (_) {}
          }
        }
      }
      app.relayout();
      /* useFrame 注销：这轮 render 没再注册的回调 = 组件已消失 */
      app._frameCbs.forEach((entry, id) => {
        if (entry.gen < app._renderGen) app._frameCbs.delete(id);
      });
    } finally {
      rendering = false;
    }
    if (renderQueued) { renderQueued = false; renderNow(); }
  }
  try {
    app._disposeEffect = effect(() => { isDark(); renderNow(); });
  } catch (err) {
    liveApps.delete(app);
    if (hidden.parentNode && hidden.parentNode.removeChild) hidden.parentNode.removeChild(hidden);
    throw err;
  }
  app.requestRender = () => { if (app._disposeEffect.run) app._disposeEffect.run(); else renderNow(); };

  function findByPath(node, path) {
    if (!node || !path) return null;
    if (node.path === path) return node;
    for (const c of node.children) {
      const found = findByPath(c, path);
      if (found) return found;
    }
    return null;
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min((typeof window !== 'undefined' && window.devicePixelRatio) || 1, 3);
    app.cssW = rect.width; app.cssH = rect.height;
    canvas.width = Math.max(1, Math.round(app.cssW * dpr));
    canvas.height = Math.max(1, Math.round(app.cssH * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    app.relayout();
  }
  if (typeof ResizeObserver !== 'undefined') {
    app._ro = new ResizeObserver(resize);
    app._ro.observe(canvas);
  }
  resize();

  /* 帧循环：按需布局/重绘，动画时连续帧 */
  let lastFrame = performance.now(), fpsEma = 60, lastStatsAt = 0;
  function frame(now) {
    if (app._destroyed) return;
    app._raf = requestAnimationFrame(frame);
    const dt = Math.min(50, Math.max(0, now - lastFrame));
    lastFrame = now;
    if (dt > 0) fpsEma = fpsEma * 0.92 + (1000 / dt) * 0.08;
    app.stats.fps = Math.round(fpsEma);
    let animating = false;

    const targetT = isDark() ? 1 : 0;
    if (Math.abs(app.themeT - targetT) > 0.001) {
      app.themeT += (targetT - app.themeT) * Math.min(1, dt / 90);
      refreshPalette();
      animating = true;
    }
    app._switches.forEach(sw => {
      const target = switchChecked(sw) ? 1 : 0;
      const cur = sw.state.switchT ?? target;
      if (Math.abs(cur - target) > 0.001) {
        sw.state.switchT = cur + (target - cur) * Math.min(1, dt / 70);
        animating = true;
      }
    });
    app._scrollables.forEach(node => {
      const vel = node.state.scrollVel || 0;
      if (Math.abs(vel) > 0.02 && !(app._dragging && app._dragging.node === node)) {
        const before = scrollYOf(node);
        const after = setScroll(app, node, before + vel * dt);
        node.state.scrollVel = vel * Math.pow(0.94, dt / 16.7);
        /* 撞到边界（或受控模式父组件没写回）就停，不空转 */
        if (after === before) node.state.scrollVel = 0;
        else animating = true;
      }
    });
    if (app.particles.length) {
      app.particles = app.particles.filter(pt => (pt.life -= dt / 650) > 0);
      app.particles.forEach(pt => {
        pt.x += pt.vx * dt / 1000; pt.y += pt.vy * dt / 1000; pt.vy += 420 * dt / 1000;
      });
      animating = true;
    }
    if (app._tweens.size) {
      [...app._tweens].forEach(tw => {
        const t = Math.min(1, (now - tw.start) / tw.duration);
        tw.sig.set(tw.from + (tw.to - tw.from) * tw.easing(t));
        if (t >= 1) {
          app._tweens.delete(tw);
          if (tw.av._tween === tw) tw.av._tween = null;
          if (tw.onDone) tw.onDone();
        }
      });
      animating = true;
    }
    if (app._frameCbs.size) {
      [...app._frameCbs.values()].forEach(entry => entry.cb(dt, now));
      animating = true;
    }
    if (app.ui.focusedPath) animating = true; /* 光标闪烁 */
    if (app._focusedNode && app._focusedNode.state.shakeUntil > now) animating = true;

    if (app._navigators) {
      app._navigators.forEach(({ state }) => {
        const tr = state.transition;
        if (tr && now - tr.start >= tr.duration) {
          state.transition = null;
          if (tr.destroyFrom) cleanupNavFrame(app, state.path, tr.from);
          app.requestRender();
        } else if (tr) animating = true;
      });
    }
    if (app._needsLayout && app.root) {
      app.stats.layouts++;
      /* 根节点撑满 canvas，width/height 不生效；margin 例外，会让根节点内缩 */
      const rm = margin4(app.root.props);
      layout(app, app.root, rm.l, rm.t,
        Math.max(0, app.cssW - rm.l - rm.r), Math.max(0, app.cssH - rm.t - rm.b));
      app._needsLayout = false;
      app._needsPaint = true;
    }
    if ((app._needsPaint || animating) && app.root) {
      ctx.clearRect(0, 0, app.cssW, app.cssH);
      ctx.fillStyle = colorOf(app, options.background, app.palette.bg);
      ctx.fillRect(0, 0, app.cssW, app.cssH);
      app._fixedQueue = [];
      paint(app, app.root);
      app.particles.forEach(pt => {
        ctx.globalAlpha = Math.max(0, pt.life);
        ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
        ctx.fillStyle = pt.color; ctx.fill();
      });
      ctx.globalAlpha = 1;
      /* fixed 浮层最后画：按 (zIndex, 出现顺序)，在一切之上 */
      const fixedQueue = app._fixedQueue
        .map((node, idx) => [node, idx])
        .sort((a, b) => ((a[0].props.zIndex ?? 0) - (b[0].props.zIndex ?? 0)) || (a[1] - b[1]));
      app._paintingFixed = true;
      fixedQueue.forEach(([node]) => paint(app, node));
      app._paintingFixed = false;
      app._fixedQueue = [];
      app.stats.paints++;
      app._needsPaint = false;
    }
    if (options.onStats && now - lastStatsAt > 600) {
      lastStatsAt = now;
      options.onStats({ ...app.stats });
    }
  }
  app._raf = requestAnimationFrame(frame);

  /* -------- 指针事件 -------- */
  function posOf(e) {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }
  function sliderSet(node, x) {
    const r = node.rect;
    const t = Math.max(0, Math.min(1, (x - r.x - 12) / Math.max(1, r.w - 24)));
    const min = node.props.min ?? 0, max = node.props.max ?? 100;
    let v = min + t * (max - min);
    if (node.props.step) v = Math.round(v / node.props.step) * node.props.step;
    if (node.props.round !== false && Number.isInteger(min) && Number.isInteger(max)) v = Math.round(v);
    if (node.props.value === undefined) node.state.value = v;
    if (typeof node.props.onChange === 'function') node.props.onChange(v);
    app.repaint();
  }
  /* 隐藏 input 的可访问名称跟随当前聚焦的 Input：label 优先，其次
   * placeholder，都没有就用通用名。读屏聚焦时听到的就是这个名字。 */
  function syncHiddenLabel(node) {
    const name = (node && (node.props.label || node.props.placeholder)) || '文本输入';
    hidden.setAttribute('aria-label', name);
    hidden.placeholder = (node && node.props.placeholder) || '';
  }
  function focusInput(node) {
    app.ui.focusedPath = node.path;
    app._focusedNode = node;
    syncHiddenLabel(node);
    hidden.value = inputValue(node);
    hidden.style.left = node.rect.x + 'px';
    hidden.style.top = node.rect.y + 'px';
    try { hidden.focus({ preventScroll: true }); } catch (_) { hidden.focus(); }
    const end = hidden.value.length;
    try { hidden.setSelectionRange(end, end); } catch (_) {}
    app.ui.caret = app.ui.selStart = app.ui.selEnd = end;
    app.repaint();
  }
  function blurInput() {
    if (!app.ui.focusedPath) return;
    app.ui.focusedPath = null;
    app._focusedNode = null;
    if (document.activeElement === hidden) hidden.blur();
    app.repaint();
  }

  /* -------- 手势事件（v1.3.0） --------
   * 事件对象：{ x, y（画布 CSS 像素坐标）, target, currentTarget,
   * node, app, pointerId, pointerType（mouse/touch/pen）, button,
   * stopPropagation() }，从目标向根冒泡，return true 也截停。
   * 指针捕获：按下后 move/up/cancel 一律发给按下时的命中路径
   * （哪怕指针已移出节点），和 setPointerCapture 一致；没按下时
   * 的 mouse move 发给当前 hover 命中。单指针：第一根手指/鼠标
   * 占用期间，其它 pointerId 的事件忽略。
   * 主键（button 0 / 触摸 / 笔）才触发 click、长按、滚动拖拽、
   * Slider/Switch/Input 聚焦；右键只发 onPointerDown/Up 和
   * onContextMenu，不误触 click。
   * 长按：按下时命中路径里最近的 onLongPress 节点决定时长
   * （longPressDelay，默认 500ms），到时立即触发（不等松手）并
   * 沿路径冒泡；移动超 10px、松手、pointercancel、滚动拖拽真正
   * 开始（移动超点击阈值 7px 且绑了滚动容器）都会取消。长按
   * 触发后本次松手不再触发 click；移动端长按引发的浏览器
   * contextmenu 被抑制，不与 onLongPress 重复（没挂 onLongPress
   * 只挂 onContextMenu 时，移动端长按照常触发 onContextMenu）。 */
  function evOf(e, x, y, hit) {
    return { x, y, target: hit ? hit.node : null,
      pointerId: e.pointerId, pointerType: e.pointerType || 'mouse',
      button: e.button ?? 0 };
  }
  function cancelLongPress() {
    if (app._longPress) { clearTimeout(app._longPress.timer); app._longPress = null; }
  }
  function armLongPress(e, hit, x, y) {
    cancelLongPress();
    const owner = [...hit.path].reverse()
      .find(nd => typeof nd.props.onLongPress === 'function');
    if (!owner) return;
    const delay = owner.props.longPressDelay ?? 500;
    const lp = { hit, x, y, pointerId: e.pointerId,
      pointerType: e.pointerType || 'mouse', timer: null };
    lp.timer = setTimeout(() => {
      if (app._longPress !== lp || app._destroyed) return;
      app._longPress = null;
      app._longPressFired = true;
      /* 浏览器 contextmenu 可能迟到松手之后，一并抑制防重复 */
      app._suppressContextMenuUntil = Date.now() + 700;
      dispatch(app, hit, 'onLongPress',
        { x, y, target: hit.node, pointerId: lp.pointerId,
          pointerType: lp.pointerType, button: 0 });
      app.repaint();
    }, delay);
    app._longPress = lp;
  }
  function isPrimary(e) { return (e.button ?? 0) === 0; }

  function onPointerDown(e) {
    if (app._activePointerId !== null && e.pointerId !== app._activePointerId) return;
    const { x, y } = posOf(e);
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    const hit = hitTestTop(app, x, y);
    /* Mac Ctrl+点击等价右键：挂了 onContextMenu 的节点不误触 click/长按 */
    const ctrlMenu = e.ctrlKey && hit
      && hit.path.some(nd => typeof nd.props.onContextMenu === 'function');
    if (!isPrimary(e) || ctrlMenu) {
      /* 右键/中键：只发 onPointerDown，不占用指针、不触发 click/长按 */
      if (hit) dispatch(app, hit, 'onPointerDown', evOf(e, x, y, hit));
      return;
    }
    app._activePointerId = e.pointerId;
    app._downHit = hit;
    app._downPos = { x, y };
    app._edgeBack = x < 24 ? { x, y } : null;
    app._moved = false;
    app._longPressFired = false;
    app._scrollables.forEach(l => { l.state.scrollVel = 0; });
    if (hit) {
      app.ui.pressedPath = hit.node.path;
      const inputNode = hit.path.find(nd => nd.type === 'Input');
      if (inputNode) focusInput(inputNode); else blurInput();
      if (hit.node.type === 'Slider') {
        app._dragging = { kind: 'slider', node: hit.node };
        sliderSet(hit.node, x);
      } else {
        /* 拖拽绑定最内层「可滚」的容器：内层内容不超高时绑外层。
         * Slider 拖拽优先（上面已处理），Input 聚焦不影响拖拽滚动。 */
        const scrollNode = [...hit.path].reverse()
          .find(nd => isScrollable(nd) && maxScrollOf(nd) > 0);
        if (scrollNode) {
          const th = scrollNode._thumb;
          if (th && x >= th.x - 8 && x <= th.x + th.w + 4 && y >= th.y && y <= th.y + th.h) {
            app._dragging = { kind: 'thumb', node: scrollNode, startY: y, startScroll: scrollYOf(scrollNode) };
          } else {
            app._dragging = { kind: 'scroll', node: scrollNode, startY: y,
              startScroll: scrollYOf(scrollNode), samples: [] };
          }
        }
      }
      /* 选字：鼠标/笔拖拽选，触摸长按选词后拖扩（优先于滚动与
       * 祖先 onLongPress）；点不可选区域清选区 */
      const selNode = [...hit.path].reverse()
        .find(nd => nd.type === 'Text' && nd.props.selectable);
      if (selNode && (e.pointerType === 'mouse' || e.pointerType === 'pen' || !e.pointerType)) {
        app._dragging = null;
        app._selecting = { anchor: { path: selNode.path, offset: charOffsetAt(app, selNode, x, y) },
          active: false, pointerId: e.pointerId };
        app._selection = null;
      } else if (selNode && e.pointerType === 'touch') {
        app._selectTimer = setTimeout(() => {
          const text = String(selNode.props.text ?? '');
          const off = charOffsetAt(app, selNode, x, y);
          let a = off, b = off;
          while (a > 0 && !/\s/.test(text[a - 1])) a--;
          while (b < text.length && !/\s/.test(text[b])) b++;
          if (a === b) { a = Math.max(0, off - 1); b = Math.min(text.length, off + 1); }
          app._selection = { anchor: { path: selNode.path, offset: a },
            focus: { path: selNode.path, offset: b } };
          app._selecting = { anchor: { path: selNode.path, offset: a },
            active: true, pointerId: e.pointerId };
          app._dragging = null;
          app._longPressFired = true;
          app._suppressContextMenuUntil = Date.now() + 700;
          cancelLongPress();
          app.repaint();
        }, 450);
      } else {
        app._selection = null;
      }
      if (!(selNode && e.pointerType === 'touch')) armLongPress(e, hit, x, y);
      dispatch(app, hit, 'onPointerDown', evOf(e, x, y, hit));
    }
    app.repaint();
  }
  function onPointerMove(e) {
    const { x, y } = posOf(e);
    const pressed = app._activePointerId !== null
      && e.pointerId === app._activePointerId;
    if (pressed && app._downPos) {
      const dist = Math.hypot(x - app._downPos.x, y - app._downPos.y);
      if (dist > 7) app._moved = true;
      if (dist > 10) cancelLongPress();
    }
    if (pressed && app._edgeBack && x - app._edgeBack.x > 60
        && Math.abs(y - app._edgeBack.y) < 80) {
      const navs = [...(app._navigators || new Map()).values()];
      const target = navs.find(n => n.controller.canPop());
      if (target) {
        app._edgeBack = null;
        app._moved = true;
        app._dragging = null;
        cancelLongPress();
        target.controller.pop();
        return;
      }
      app._edgeBack = null;
    }
    if (pressed && app._selecting && e.pointerId === app._selecting.pointerId) {
      const dist = app._downPos ? Math.hypot(x - app._downPos.x, y - app._downPos.y) : 0;
      if (dist > 4) app._selecting.active = true;
      if (app._selecting.active) {
        cancelLongPress();
        const hit2 = hitTestTop(app, x, y);
        let node2 = hit2 ? [...hit2.path].reverse()
          .find(nd => nd.type === 'Text' && nd.props.selectable) : null;
        if (!node2 && app._selectables.length) {
          node2 = app._selectables.reduce((best, nd) => {
            const dy = y < nd.rect.y ? nd.rect.y - y
              : y > nd.rect.y + nd.rect.h ? y - nd.rect.y - nd.rect.h : 0;
            return !best || dy < best.dy ? { nd, dy } : best;
          }, null).nd;
        }
        if (node2) {
          app._selection = { anchor: app._selecting.anchor,
            focus: { path: node2.path, offset: charOffsetAt(app, node2, x, y) } };
          app.repaint();
        }
        return;
      }
    }
    const drag = pressed ? app._dragging : null;
    if (drag && drag.kind === 'slider') {
      sliderSet(drag.node, x);
    } else if (drag && drag.kind === 'scroll') {
      if (app._moved) cancelLongPress(); /* 滚动拖拽开始，长按取消 */
      setScroll(app, drag.node, drag.startScroll - (y - drag.startY));
      const now = performance.now();
      drag.samples.push({ y, t: now });
      drag.samples = drag.samples.filter(s => now - s.t < 90);
      app.repaint();
    } else if (drag && drag.kind === 'thumb') {
      if (app._moved) cancelLongPress();
      const r = drag.node.rect;
      const contentH = contentHeightOf(drag.node);
      const thumbH = Math.max(36, r.h * r.h / contentH);
      setScroll(app, drag.node, drag.startScroll
        + (y - drag.startY) * (contentH - r.h) / Math.max(1, r.h - thumbH));
    }
    if (pressed) {
      /* 捕获语义：move 发给按下路径，哪怕已移出节点 */
      if (app._downHit) dispatch(app, app._downHit, 'onPointerMove', evOf(e, x, y, app._downHit));
      return;
    }
    if (app._activePointerId !== null) return; /* 别的指针占用中 */
    if (e.pointerType === 'mouse' && app.root) {
      const hit = hitTestTop(app, x, y);
      if (hit) dispatch(app, hit, 'onPointerMove', evOf(e, x, y, hit));
      const newHover = hit ? hit.node.path : null;
      const rowNode = hit ? hit.path.find(nd => nd.path.includes('/row/')) : null;
      const newRow = rowNode ? rowNode.path : null;
      if (newHover !== app.ui.hoverPath || newRow !== app.ui.hoverRowPath) {
        app.ui.hoverPath = newHover;
        app.ui.hoverRowPath = newRow;
        const clickable = hit && (typeof hit.node.props.onClick === 'function'
          || typeof hit.node.props.onLongPress === 'function'
          || typeof hit.node.props.onContextMenu === 'function');
        const cursorNode = hit ? [...hit.path].reverse().find(nd => nd.props.cursor) : null;
        canvas.style.cursor = !hit ? 'default'
          : hit.node.props.disabled ? 'not-allowed'
          : cursorNode ? cursorNode.props.cursor
          : hit.node.type === 'Text' && hit.node.props.selectable ? 'text'
          : ['Button', 'Switch', 'Slider', 'ScrollList', 'ScrollView'].includes(hit.node.type) || clickable ? 'pointer'
          : hit.node.type === 'Input' ? 'text' : 'default';
        app.repaint();
      }
    }
  }
  function endPointer(e, cancelled) {
    const { x, y } = posOf(e);
    if (!isPrimary(e)) {
      const hit = hitTestTop(app, x, y);
      if (hit) dispatch(app, hit, cancelled ? 'onPointerCancel' : 'onPointerUp',
        evOf(e, x, y, hit));
      return;
    }
    if (app._activePointerId !== null && e.pointerId !== app._activePointerId) return;
    cancelLongPress();
    if (app._selectTimer) { clearTimeout(app._selectTimer); app._selectTimer = null; }
    if (app._selecting && app._selecting.active) app._moved = true;
    app._selecting = null;
    app._edgeBack = null;
    const drag = app._dragging;
    if (!cancelled && drag && drag.kind === 'scroll' && app._moved) {
      const s = drag.samples;
      if (s.length >= 2) {
        const first = s[0], last = s[s.length - 1];
        if (last.t > first.t) drag.node.state.scrollVel = -(last.y - first.y) / (last.t - first.t);
      }
    }
    if (app._downHit) {
      dispatch(app, app._downHit, cancelled ? 'onPointerCancel' : 'onPointerUp',
        evOf(e, x, y, app._downHit));
    }
    if (!cancelled && !app._moved && !app._longPressFired && app._downHit && app.root) {
      const hit = hitTestTop(app, x, y);
      if (hit && hit.node.path === app._downHit.node.path && !hit.node.props.disabled) {
        if (hit.node.type === 'Switch') {
          const next = !switchChecked(hit.node);
          if (hit.node.props.checked === undefined) hit.node.state.checked = next;
          if (typeof hit.node.props.onChange === 'function') hit.node.props.onChange(next);
          app.requestRender();
        }
        dispatch(app, hit, 'onClick', evOf(e, x, y, hit));
      }
    }
    app._dragging = null;
    app._downHit = null;
    app._downPos = null;
    app._activePointerId = null;
    app._longPressFired = false;
    app.ui.pressedPath = null;
    app.repaint();
  }
  function onPointerUp(e) { endPointer(e, false); }
  function onPointerCancel(e) { endPointer(e, true); }
  function onContextMenu(e) {
    const { x, y } = posOf(e);
    const hit = hitTestTop(app, x, y);
    if (!hit) return;
    const hasMenu = hit.path.some(nd => typeof nd.props.onContextMenu === 'function');
    const hasLongPress = hit.path.some(nd => typeof nd.props.onLongPress === 'function');
    /* 挂了 onLongPress 时，移动端长按引发的 contextmenu 抑制掉，
     * 免得和 onLongPress 重复触发（浏览器菜单照样阻止） */
    if (hasLongPress && (app._longPress || app._longPressFired
        || Date.now() < app._suppressContextMenuUntil)) {
      e.preventDefault();
      return;
    }
    if (!hasMenu) return; /* 没挂处理函数就不劫持浏览器默认菜单 */
    e.preventDefault();
    dispatch(app, hit, 'onContextMenu',
      { x, y, target: hit.node, pointerId: e.pointerId,
        pointerType: e.pointerType || 'mouse', button: 2 });
    app.repaint();
  }
  function onPointerLeave() {
    app.ui.hoverPath = null;
    app.ui.hoverRowPath = null;
    app.repaint();
  }
  function onWheel(e) {
    const { x, y } = posOf(e);
    if (!app.root) return;
    const hit = hitTestTop(app, x, y);
    if (!hit) return;
    let delta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    if (!delta) return;
    /* 嵌套链式消费：内层先滚，到边界后剩余 delta 传外层；
     * 全部到边界则不 preventDefault，让页面自己滚。浮层遮罩命中
     * 时路径里没有滚动容器，滚轮自然被挡住。 */
    const chain = hit.path.filter(isScrollable).reverse();
    let consumed = false;
    for (const node of chain) {
      if (delta === 0) break;
      const cur = scrollYOf(node);
      const capacity = delta > 0 ? maxScrollOf(node) - cur : cur;
      if (capacity <= 0) continue;
      const use = Math.sign(delta) * Math.min(Math.abs(delta), capacity);
      node.state.scrollVel = 0;
      setScroll(app, node, cur + use);
      delta -= use;
      consumed = true;
    }
    if (consumed) e.preventDefault();
  }
  function onCopyKey(e) {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'c' || e.key === 'C')
        && !app.ui.focusedPath && selectionTextOf(app)) {
      e.preventDefault();
      app.copySelection();
    }
  }
  function onHashChange() {
    if (typeof location === 'undefined' || !app._navigators) return;
    app._navigators.forEach(({ state, controller }) => {
      if (!state.hashEnabled || state._hashWriting) return;
      const name = location.hash.replace(/^#\//, '');
      const top = state.stack[state.stack.length - 1];
      if (!name || name === top.name) return;
      const below = state.stack[state.stack.length - 2];
      if (below && below.name === name) controller.pop();
    });
  }
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('keydown', onCopyKey);
  }
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('hashchange', onHashChange);
  }
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerCancel);
  canvas.addEventListener('pointerleave', onPointerLeave);
  canvas.addEventListener('contextmenu', onContextMenu);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  /* -------- 隐藏 input：键盘与 IME -------- */
  function syncFromHidden() {
    const node = app._focusedNode;
    if (!node) return;
    const v = hidden.value;
    app.ui.caret = hidden.selectionStart ?? v.length;
    app.ui.selStart = hidden.selectionStart ?? app.ui.caret;
    app.ui.selEnd = hidden.selectionEnd ?? app.ui.caret;
    if (node.props.value === undefined) node.state.value = v;
    if (typeof node.props.onInput === 'function') node.props.onInput(v);
    else if (typeof node.props.onChange === 'function') node.props.onChange(v);
    app.requestRender();
    app.repaint();
  }
  function onSelectionChange() {
    if (document.activeElement === hidden && app._focusedNode) {
      app.ui.caret = hidden.selectionStart ?? hidden.value.length;
      app.ui.selStart = hidden.selectionStart ?? app.ui.caret;
      app.ui.selEnd = hidden.selectionEnd ?? app.ui.caret;
      app.repaint();
    }
  }
  hidden.addEventListener('input', syncFromHidden);
  hidden.addEventListener('keyup', onSelectionChange);
  hidden.addEventListener('compositionstart', () => { app.ui.composing = true; app.repaint(); });
  hidden.addEventListener('compositionend', () => { app.ui.composing = false; syncFromHidden(); });
  hidden.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !app.ui.composing && app._focusedNode) {
      e.preventDefault();
      const node = app._focusedNode;
      const fn = node.props.onSubmit || node.props.onEnter;
      if (typeof fn === 'function') fn(hidden.value);
    }
  });
  hidden.addEventListener('blur', () => {
    if (app.ui.focusedPath) { app.ui.focusedPath = null; app._focusedNode = null; app.repaint(); }
  });
  document.addEventListener('selectionchange', onSelectionChange);

  return app;
}
function render(rootInput, canvas, options) {
  return createApp(canvas, rootInput, options);
}

return {
  VERSION, signal, computed, effect, useSignal, useApp, useFrame, useAnimatedValue, EASINGS,
  jsx, jsxs, h, createElement, Fragment,
  Column, Row, View, Text, Button, Input, Switch, Slider, ScrollList, ScrollView, Image, Spacer, Paw,
  Navigator, useNavigation,
  createApp, render, transformJSX
};
})();


/* ES module 出口（页面内嵌版用 window.CanvasUI，仓库版用具名导出） */
export const {
  VERSION, signal, computed, effect, useSignal, useApp, useFrame, useAnimatedValue, EASINGS,
  jsx, jsxs, h, createElement, Fragment,
  Column, Row, View, Text, Button, Input, Switch, Slider, ScrollList, ScrollView, Image, Spacer, Paw,
  Navigator, useNavigation,
  createApp, render, transformJSX
} = CanvasUI;
export default CanvasUI;
