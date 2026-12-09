# canvas-ui.js

**用 JSX 写 Canvas 应用**：声明式组件 + 简化 Flexbox 布局 + Canvas2D 渲染 + signals 状态，单文件、零依赖。整个界面画在一块 `<canvas>` 上——按钮、输入框、虚拟列表全是画的，DOM 里没有可见控件。

```jsx
import { createApp, useSignal, Column, Text, Button } from './canvas-ui.js'

function App() {
  const count = useSignal(0)
  return (
    <Column padding={24} gap={12} align="start">
      <Text size={24} weight={700}>计数 {count.get()}</Text>
      <Button onClick={() => count.set(c => c + 1)}>+1</Button>
    </Column>
  )
}
createApp(document.querySelector('#app'), App)
```

## 为什么

Flutter Web、Compose Multiplatform for Web 都是这条路线：不用 DOM，自己布局、自己画像素，换来跨平台一致的视觉。这个库是同一思想的 JS 极简版——核心四层（声明式节点树、Flex 布局、Canvas2D 渲染、命中测试 / IME / 虚拟滚动）都在一个文件里，注释齐全，可以直接读源码。

和 DOM 框架（React/Vue）的区别：没有 DOM 树、没有 CSS，布局和绘制全自己算；代价也和 Flutter Web 同类——文字不能选中复制、没有无障碍语义树、SEO 不友好。**适合应用界面，不适合内容页。**

## 快速开始

把 `canvas-ui.js` 放到你的项目里，准备一块 canvas。JSX 需要编译，三种姿势任选：

### esbuild（automatic runtime）

库导出了 `jsx / jsxs / Fragment`，仓库里带了垫片 `canvas-ui/jsx-runtime.js`：

```bash
esbuild app.jsx --bundle --jsx=automatic --jsx-import-source=./canvas-ui
```

### Vite

```js
// vite.config.js
export default {
  esbuild: { jsx: 'automatic', jsxImportSource: './canvas-ui' }
}
```

（路径按你的目录结构调整；垫片内容就是一行 `export { jsx, jsxs, Fragment } from '../canvas-ui.js'`。）

### 不用构建工具

手写 `h()` 调用：`h(Column, { padding: 24 }, h(Text, null, '你好'))`；或者用库自带的迷你转译器 `transformJSX(source)` 在浏览器里把 JSX 源码转成 `jsx()` 调用再执行（支持元素、Fragment、展开属性、条件渲染、数组 `map`；不支持 TypeScript 语法）。`examples/` 里的四个示例就是这么跑的，双击打开或任意静态伺服即可：

- [examples/counter.html](examples/counter.html) — 计数器 + 开关
- [examples/todo.html](examples/todo.html) — 输入框（中文 IME）+ 1000 条虚拟滚动列表
- [examples/flex-layout.html](examples/flex-layout.html) — flex / margin / flexShrink / justify 一次看全
- [examples/scroll-view.html](examples/scroll-view.html) — ScrollView 混合内容一页滚 + 嵌套 ScrollList
- [examples/clippup-home.html](examples/clippup-home.html) — 真实产品首页原型：剪贴汪「小狗邮差」首页（动画小狗、状态卡、航空信变高卡片、点按复制、长按菜单、Toast、设置页），验证库做产品界面的能力边界

## 组件 API

| 组件 | 说明 |
|---|---|
| `Column` / `Row` / `View` | 布局容器。Column 纵向、Row 横向、View 是带背景的盒子（纵向排子节点）。没有 `direction` prop，想横向排请嵌 `Row`。 |
| `Text` | `size / weight / color / align(left\|center\|right) / wrap / lineHeight / mono / strike`。子节点是文字，可混表达式。默认不换行、超宽省略，`wrap` 开启换行。 |
| `Button` | `onClick(e)`、`variant="ghost"` 次要样式、`size / padX / height / background / color / radius`。事件对象有 `e.x / e.y / e.app / e.stopPropagation()`。 |
| `Input` | 单行输入框。`value` + `onInput(v)` 受控，或不传 value 用内部状态；`placeholder / label / onSubmit(v)`（回车）/ `shake`。键盘与 IME 由隐藏 DOM input 承接，光标、选区、组词下划线画回 canvas。`label` 是给屏幕阅读器的可访问名称（不显示），不传则用 `placeholder`。 |
| `Switch` | `checked` + `onChange(v)`。`checked` 只接受布尔值，写 `checked={false}`；字符串 `checked="false"` 会报错（`"false"` 在 JS 里是 truthy，有歧义）。 |
| `Slider` | `min / max / value / onChange(v) / step`，可拖拽也可点轨道跳转。 |
| `ScrollList` | 虚拟滚动列表：`items` 数组 + `rowHeight` + `renderItem(item, index)`。滚轮、拖拽、惯性、滚动条内置，只绘制可见行。也支持 `scrollTop / onScroll / resetScroll / scrollbar`，语义同 ScrollView。 |
| `ScrollView` | 通用纵向滚动容器：任意子节点按 Column 语义排版，内容超高可滚。详见下面「滚动」一节。 |
| `Image` | `src / width / height / radius / fit(cover\|contain\|fill)`，加载完成自动重绘。 |
| `Spacer` | 占位，常配 `flex={1}` 把两边顶开。 |
| 自定义组件 | 普通函数，接收 props（含 children）返回 JSX，大写开头。条件渲染、列表 `map` 都是普通 JS，`key` 可选。 |

## 布局 props

- **padding / gap**：padding 数字，或数组简写 `[全部]` / `[上下, 左右]` / `[上, 左右, 下]` / `[上, 右, 下, 左]`，或 `{top, right, bottom, left}`；也有 `paddingX / paddingY / paddingTop` 等变体（单边优先级最高）。不能为负。
- **margin**：外边距，真实现——占空间但不画背景、不响应点击。写法同 padding。主轴上与 gap 叠加、相邻 margin **不折叠**（和 CSS 不同）；交叉轴 stretch 时扣掉自己的 margin。可以为负。
- **flex / flexShrink**：`flex`（flexGrow）在主轴按比例瓜分剩余空间；flex 子节点按分到的份额测量，所以 Row 里 flex 列的 wrap 长文本会正确换行、不会挤走固定宽的兄弟（v1.2.1，剪贴汪原型实测修复）。`flexShrink` 是空间不足时的压缩比例（按 flexShrink × 基础尺寸压缩，下限 `minWidth / minHeight`）；**默认 0**（和 CSS 默认 1 不同），不传不压缩。
- **align / justify**：align 是交叉轴对齐 `start | center | end | stretch`（默认 stretch，所以 Column 里的按钮默认拉满宽度）；justify 是主轴分布 `start | center | end | space-between | space-around | space-evenly`。也接受 CSS 习惯的 `flex-start / flex-end`。
- **width / height**：固定尺寸（数字，CSS 像素），是含 padding 的**外框总宽/总高**（border-box）。不传按内容测量：Column 里默认 stretch 占满父宽，Row 里默认内容宽、`flex={1}` 占剩余。根节点强制撑满 canvas，width/height 不生效。
- **background / color**：颜色值，或主题 token：`bg / card / ink / sub / faint / accent / accent2 / accentInk / line / chip / rowHover / track / doneInk`，用 token 的颜色随深色主题过渡。
- **radius / border / shadow**：圆角、描边、投影开关。
- **onClick 等事件**：任何节点都能挂 `onClick / onPointerDown`，事件从目标向根冒泡，`e.stopPropagation()` 截停。没有 onPointerUp / 长按 / 右键事件（长按要自己用 onPointerDown + 定时器拼，见 clippup-home 示例）。
- **offsetX / offsetY**：只挪绘制位置、不参与布局的偏移（可为负），邻居不动，命中测试跟随。动画位移、浮层错位靠它；没有 rotate/scale 变换 prop。

### 传错会报错，不静默

这个库的态度：**静默失败比不支持更伤人**。所以：

- 未知/拼错的 prop 直接报错并建议最接近的已知 prop（`widht` → width，`direction` → 提示嵌 Row），style 对象里的键同等校验。
- 数值 props 必须传数字。纯数字字符串 `height="100"` 自动转换；`height="100%"`、`height="100px"` 不支持，报错指出是哪个 prop。想占满父元素靠 stretch / `flex={1}`，不要写百分比。
- 尺寸/间距类不许负数（`width={-100}`、`gap={-50}` 报错）；margin、Slider 的 min/max/value 可以为负，opacity 超出 0~1 钳制。
- 枚举拼错（`align="centre"`）报错并列出合法值。
- 布尔 prop 只接受布尔（`checked="false"` 报错）。

## 滚动：ScrollView 与 ScrollList

两种滚动容器，共用同一套手势（滚轮、拖拽、惯性、滚动条）：

- **ScrollList**：等高行长列表，虚拟化只画可见行，1000 行不怕。
- **ScrollView**：任意混合内容一页滚——标题、图片、表单、长文本随便混。子节点**全量布局**（滚出视口的跳过绘制），内容几百个节点没问题，几千行等高数据请用 ScrollList。

```jsx
<ScrollView flex={1} padding={16} gap={14} background="card" radius={18} border>
  <Text size={22} weight={700}>标题</Text>
  <Image height={160} radius={14} />
  <Input placeholder="表单也能放" />
  <Text wrap>很长的正文……</Text>
  <Button onClick={save}>保存</Button>
</ScrollView>
```

语义（都写死在这里，不靠猜）：

- **只做纵向滚动**，没有 `direction` / `horizontal` / `overflow` prop，写了会报错并指路。某一行想横向排，在里面嵌 `Row`。
- 子节点按 Column 排：`padding / gap / margin / align`（默认 stretch 占满内容宽）照常；`justify` 只在内容比容器矮时分配空余，内容超高时没有空余、不生效。
- **直接子节点不能写 `flex / flexGrow / flexShrink`**：内容高度是子节点固有高度之和，没有「剩余空间」可瓜分，写了当场报错。占固定高度写 `height`，撑间距用 `<Spacer height={n} />`；flex 用在更深层、高度确定的容器里不受影响。
- 容器自身尺寸和普通节点一样：`height` 定高，或在 Column 里 `flex={1}` 占剩余；都不给且可用高无限时默认 240。所以嵌在 ScrollView 里的 ScrollList / ScrollView 不写 height 就是 240 高。
- **受控/非受控**与 Input 同风格：不传 `scrollTop` 是非受控，位置内部管，`onScroll(v)` 只通知；传了 `scrollTop` 是受控，滚轮/拖拽/惯性只调 `onScroll(目标值)`，父组件写回才动（只传不接等于锁死）。`scrollTop` 越界（负数或超过最大值）显示时钳制。`resetScroll` 值变化时回顶；`scrollbar={false}` 藏滚动条（仍可滚）。
- **嵌套滚动**：滚轮优先内层，内层到边界后剩余量继续传外层，全部到边界则不拦截、页面自己滚。拖拽绑定按下时最内层「可滚」的容器（内层内容不超高则绑外层），拖到边界不转交外层。Slider 拖拽优先于滚动拖拽。
- resize 变高、内容变短时滚动位置自动钳制，不会滚过头露出空白。滚出去的节点点不到、滚进来的点得准，绘制裁剪在视口内（圆角按圆角裁）。

## 状态：signal

```js
import { signal, computed, effect, useSignal } from './canvas-ui.js'

const count = signal(0)              // 组件外定义，全局共享
const doubled = computed(() => count.get() * 2)
effect(() => console.log('变了', count.get()))

function App() {
  const local = useSignal(0)         // 组件内定义，跨重渲染保留
  return <Button onClick={() => local.set(c => c + 1)}>{local.get()}</Button>
}
```

渲染时读过的 signal 变了，组件树自动重新展开并重绘；滚动位置、输入框焦点等内部状态按节点位置保留。`useSignal` 不要写在条件分支里，顺序要稳定。

`createApp(canvas, App, options)` 的 options：`dark` 传 `signal<boolean>` 控制深色主题（颜色逐帧插值）；`onStats` 每 600ms 回调 `{fps, paints, visibleRows}`；`background` 画布底色。返回的 app 有 `destroy() / repaint() / burst(x, y) / stats`。别名 `render(App, canvas)` 也可用。

## 动画（v1.2.0）

两个 hook + 绘制偏移，够做产品级动效的最小集：

```jsx
import { useFrame, useAnimatedValue, Image, View, Column } from './canvas-ui.js'

function Puppy() {
  const clock = useSignal(0)
  useFrame((dt, now) => clock.set(now))        // 连续动画：每帧回调，组件消失自动注销
  const lift = Math.abs(Math.sin(clock.get() / 140)) * 24
  const toastY = useAnimatedValue(70)          // 补间动画：数值 signal + animateTo
  // toastY.animateTo(0, { duration: 260, easing: 'spring', onDone })
  return (
    <Column align="center">
      <Image src="pup.webp" width={140} height={86} fit="contain" offsetY={-lift} />
      <View width={92 - lift * 1.5} height={10} radius={999}
            background="#000" opacity={0.16 - lift * 0.003} />
    </Column>
  )
}
```

- `useFrame(cb)`：`cb(dtMs, nowMs)` 每帧调用；组件从树上消失后自动注销，不用手动清理。
- `useAnimatedValue(initial)`：返回带 `get/peek/set/subscribe` 的数值 signal，另有 `animateTo(target, {duration, easing, onDone})`、`stop()`、`animating`。easing 内置 `linear / easeOut / easeIn / easeInOut / spring`（轻微过冲），也可传函数；传错当场报错。系统开了「减少动态效果」时 animateTo 直接跳到终点。
- 动画值变化走 signal → **整棵组件树每帧重新展开 + 布局**。原型/产品首页规模（几百节点）没问题（剪贴汪原型桩环境约 6ms/帧）；几千节点别这么玩。没有布局动画（FLIP）、没有 rotate/scale、没有手势驱动的物理动画。

## 已知限制（如实写）

- **文字不能选中复制**，也没有查找、SEO——canvas 里只有像素。
- **无障碍**：没有给屏幕阅读器的语义树，canvas 里的文字/按钮读屏读不到（Flutter Web 要为此额外维护一棵隐藏 DOM，这个库还没做，认真产品请慎用）。例外是输入框：承接 IME 的隐藏 input 是真 DOM 输入框，聚焦时读屏能读到它的可访问名称（`label`，没传用 `placeholder`）和已输入内容；canvas 元素本身带默认 `aria-label="Canvas 应用界面"`，可自行覆盖。
- **输入框是单行**的，靠隐藏 input 承接 IME；多行编辑、富文本没有。
- **布局是简化 Flexbox**：没有 flex-wrap、绝对定位（浮层靠负 margin + offset 硬凑，见 clippup-home 的 Toast/底部菜单）、百分比尺寸、overflow 裁剪（子节点会画出圆角外）、渐变/虚线边框（航空信条纹要一排小色块拼）。margin 相邻不折叠；flexShrink 默认 0。文字换行按字符切，不做复杂断行规则。
- **滚动只有纵向**：ScrollView / ScrollList 都不支持横向滚动；ScrollView 子节点全量布局，长等高列表请用虚拟化的 ScrollList。
- **重渲染是整树展开**：signal 变化会重新跑一遍组件函数（只画可见行，列表不怕长），但别在组件函数里做重计算或副作用。
- **迷你转译器**只覆盖常用 JSX 子集：不支持 TypeScript、正则字面量里别写 `<` 和引号。正式项目请用 esbuild/Vite 编译 JSX。

## 测试

```bash
npm test   # node tests/run.mjs，canvas/document 桩环境，147 项断言
```

## License

MIT © MANSOUL
