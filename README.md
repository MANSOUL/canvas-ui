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
- [examples/overlays-gestures.html](examples/overlays-gestures.html) — 浮层与手势：absolute 角标、fixed 遮罩+底部菜单、Toast、clip、长按/右键、拖拽
- [examples/clippup-home.html](examples/clippup-home.html) — 真实产品首页原型：剪贴汪「小狗邮差」首页（Navigator 转场、变高虚拟列表、选字复制、动画快路径、长按菜单、Toast）
- [examples/navigation-selection.html](examples/navigation-selection.html) — Navigator 页面栈 + 选字 + 1000 条变高虚拟列表

## 组件 API

| 组件 | 说明 |
|---|---|
| `Column` / `Row` / `View` | 布局容器。Column 纵向、Row 横向、View 是带背景的盒子（纵向排子节点）。没有 `direction` prop，想横向排请嵌 `Row`。 |
| `Text` | `size / weight / color / align(left\|center\|right) / wrap / lineHeight / mono / strike / selectable`。默认不换行、超宽省略，`wrap` 换行；`selectable` 可拖拽选字复制（见「文字选中」）。 |
| `Button` | `onClick(e)`、`variant="ghost"`、`disabled`（变淡、不触发 click、光标 not-allowed）、`size / padX / height / background / color / radius`。 |
| `Input` | 单行输入框。`value` + `onInput(v)` 受控，或不传 value 用内部状态；`placeholder / label / onSubmit(v)`（回车）/ `shake`。键盘与 IME 由隐藏 DOM input 承接，光标、选区、组词下划线画回 canvas。`label` 是给屏幕阅读器的可访问名称（不显示），不传则用 `placeholder`。 |
| `Switch` | `checked` + `onChange(v)`。`checked` 只接受布尔值，写 `checked={false}`；字符串 `checked="false"` 会报错（`"false"` 在 JS 里是 truthy，有歧义）。 |
| `Slider` | `min / max / value / onChange(v) / step`，可拖拽也可点轨道跳转。 |
| `ScrollList` | 虚拟滚动列表：`items` + `renderItem`，等高行 `rowHeight` 或变高行 `estimatedRowHeight`（二选一，实测修正、只画可见行）。`border={false}` 且不给 background 时透明无框。 |
| `ScrollView` | 通用纵向滚动容器：任意子节点按 Column 语义排版，内容超高可滚。详见下面「滚动」一节。 |
| `Image` | `src`（URL / Blob / ImageBitmap）/ `fit` / `onLoad` / `onError`（失败画破图占位不静默）。 |
| `Spacer` | 占位，常配 `flex={1}` 把两边顶开。 |
| `Navigator` | 页面栈：`screens={{home: Home}}` + `initial` + `transition(slide\|fade\|none)` + `hash` + `keepAlive`。见「导航」。 |
| 自定义组件 | 普通函数，接收 props（含 children）返回 JSX，大写开头。条件渲染、列表 `map` 都是普通 JS，`key` 可选。 |

## 布局 props

- **padding / gap**：padding 数字，或数组简写 `[全部]` / `[上下, 左右]` / `[上, 左右, 下]` / `[上, 右, 下, 左]`，或 `{top, right, bottom, left}`；也有 `paddingX / paddingY / paddingTop` 等变体（单边优先级最高）。不能为负。
- **margin**：外边距，真实现——占空间但不画背景、不响应点击。写法同 padding。主轴上与 gap 叠加、相邻 margin **不折叠**（和 CSS 不同）；交叉轴 stretch 时扣掉自己的 margin。可以为负。
- **flex / flexShrink**：`flex`（flexGrow）在主轴按比例瓜分剩余空间；flex 子节点按分到的份额测量，所以 Row 里 flex 列的 wrap 长文本会正确换行、不会挤走固定宽的兄弟（v1.2.1，剪贴汪原型实测修复）。`flexShrink` 是空间不足时的压缩比例（按 flexShrink × 基础尺寸压缩，下限 `minWidth / minHeight`）；**默认 0**（和 CSS 默认 1 不同），不传不压缩。
- **align / justify**：align 是交叉轴对齐 `start | center | end | stretch`（默认 stretch，所以 Column 里的按钮默认拉满宽度）；justify 是主轴分布 `start | center | end | space-between | space-around | space-evenly`。也接受 CSS 习惯的 `flex-start / flex-end`。
- **width / height**：固定尺寸（数字，CSS 像素），是含 padding 的**外框总宽/总高**（border-box）。不传按内容测量：Column 里默认 stretch 占满父宽，Row 里默认内容宽、`flex={1}` 占剩余。根节点强制撑满 canvas，width/height 不生效。
- **background / color**：颜色值、主题 token（`bg / card / ink / sub / faint / accent / accent2 / accentInk / line / chip / rowHover / track / doneInk`），或渐变字符串 `linear-gradient(...)` / `repeating-linear-gradient(to right, #e4572e 0 14px, #3a6ea5 14px 28px)`（background 专用，色标位置 % 或 px）。
- **radius / border / shadow**：圆角、描边、投影开关。
- **绘制变换**：`offsetX / offsetY`（平移，命中跟随）、`rotate`（度，绕中心；命中按未旋转矩形近似）、`scale / scaleX / scaleY`、`opacity`。这几个可直接绑 AnimatedValue 走绘制快路径（见「动画」）。`cursor` prop：`default|pointer|text|grab|grabbing|not-allowed|move`。

### 传错会报错，不静默

这个库的态度：**静默失败比不支持更伤人**。所以：

- 未知/拼错的 prop 直接报错并建议最接近的已知 prop（`widht` → width，`direction` → 提示嵌 Row），style 对象里的键同等校验。
- 数值 props 必须传数字。纯数字字符串 `height="100"` 自动转换；`height="100%"`、`height="100px"` 不支持，报错指出是哪个 prop。想占满父元素靠 stretch / `flex={1}`，不要写百分比。
- 尺寸/间距类不许负数（`width={-100}`、`gap={-50}` 报错）；margin、Slider 的 min/max/value 可以为负，opacity 超出 0~1 钳制。
- 枚举拼错（`align="centre"`）报错并列出合法值。
- 布尔 prop 只接受布尔（`checked="false"` 报错）。

## 浮层与绝对定位（v1.3.0）

`position` 四种模式，语义写死在这里：

| position | 在流里？ | 定位基准 | 用途 |
|---|---|---|---|
| `static`（默认） | 是 | — | 普通排版 |
| `relative` | 是 | 自己成为后代 absolute 的基准 | 给角标/浮层当锚点。**不做偏移**，传 `top/left` 会报错指路 `offsetX/offsetY` |
| `absolute` | 否 | 最近的定位祖先（`relative/absolute/fixed`）的 border-box，没有则根节点 | 角标、卡片内浮层、贴边条纹 |
| `fixed` | 否 | 根节点（canvas） | 遮罩、底部菜单、Toast、Dialog |

```jsx
<Column>  {/* 根节点撑满 canvas，浮层挂在它的孩子里 */}
  <ScrollView flex={1}>{/* 内容 */}</ScrollView>
  {menu && <View position="fixed" left={0} right={0} top={0} bottom={0} zIndex={10}
                 background="rgba(58,42,30,0.45)" onClick={close} />}
  {menu && <Column position="fixed" left={16} right={16} bottom={16} zIndex={11}
                   background="card" radius={18} padding={16}>{/* 菜单 */}</Column>}
</Column>
```

- **脱离流**：absolute/fixed 不占父空间、不参与 flex/gap/justify 分配、不撑大父的 intrinsic 尺寸；写 `flex/alignSelf` 会报错（不会生效就不许写）。
- **边**：`top/right/bottom/left` 只在 absolute/fixed 合法（流内传了报错指路），数字、可为负（角标探出基准框）。边定的是 **margin 外框**的位置，margin 照常生效、border-box 在 margin 内侧。`left+right` 同时给 = 横向拉伸定宽，`top+bottom` = 纵向拉伸定高，再给 `width/height` 是冲突、报错；单边 + 内容/显式尺寸定位；一边都不给默认贴基准左上。`offsetX/offsetY` 在定位结果上继续叠加（菜单滑入动画靠它）。
- **z 序只在同父兄弟间比较**（不做全局 z 序，免得命中/裁剪语义爆炸）：排序键 `(zIndex ?? 0, 是否脱离流, 文档顺序)`——默认流内在下、absolute/fixed 在上、后写的在上；显式 `zIndex` 可跨越默认（流内 `zIndex={2}` 盖住默认 absolute，`zIndex={-1}` 沉到流内之下）。父节点的子树作为整体参与上一层排序，子节点 zIndex 再大也跳不出父层。**fixed 是唯一例外**：它逃逸祖先 clip/offset/opacity 与滚动，在根层最后统一绘制、命中最先，fixed 之间按 `(zIndex, 出现顺序)` 全局排序。
- **命中与绘制严格逆序**：浮层挡住下层。遮罩 = 全屏 fixed + 半透明 background + `onClick` 关闭，菜单是它的兄弟、zIndex 更高，点菜单不穿透、点遮罩关闭。没有 `pointerEvents`：节点 rect 内都会挡命中（写了会报错说明），Toast 这类不想挡点击的请缩小 rect。
- **与滚动**：ScrollView 是定位边界——它内部的 absolute 相对**内容盒**定位、随内容滚动、被视口裁剪（哪怕外面有定位祖先也不逃出去）；不跟滚的浮层用 `fixed`，或把浮层挂到 ScrollView 外层。ScrollList 的行不能 absolute/zIndex（报错），行内 absolute 默认以行槽位为基准，行写 `relative` 则以行框为基准；行内 fixed 只在该行可见时存在。
- 根节点不能 absolute/fixed（它撑满 canvas），写了报错。事件冒泡按组件树走（和 React Portal 一样），fixed 浮层里的点击会冒泡到它在树上的祖先，不想冒泡用 `stopPropagation()`。`Input/Slider/ScrollView` 本来就占满可用宽，absolute 只给单边时会占满剩余宽，定宽请写 `width`。

## 手势事件（v1.3.0）

任何节点都能挂，事件从目标向根冒泡，`e.stopPropagation()` 或 `return true` 截停。事件对象：`{ x, y, target, currentTarget, app, pointerId, pointerType, button, stopPropagation }`，坐标是画布 CSS 像素。

- `onClick / onPointerDown / onPointerUp / onPointerMove / onPointerCancel`：指针捕获语义——按下后 move/up/cancel 一律发给**按下时的命中路径**（移出节点也发，和 `setPointerCapture` 一致）；没按下时的 mouse move 发给当前 hover 命中。拖拽（方块、滑杆式交互）靠 down 记起点 + move 跟随 + up 收尾。
- `onLongPress`：库统一判定，不用自己拼定时器。按下时命中路径里最近的 `onLongPress` 节点决定时长（`longPressDelay`，默认 500ms；只传 delay 不传 handler 会报错），到时**立即触发**（不等松手）并冒泡；移动超 10px、松手、pointercancel、滚动拖拽真正开始都会取消；触发后本次松手不再触发 click。拖滚动不会误触长按/click。
- `onContextMenu`：右键触发并阻止浏览器默认菜单（没挂 handler 的区域不劫持默认菜单）。右键 down/up 不触发 click/长按/滚动。移动端长按引发的浏览器 contextmenu 在挂了 `onLongPress` 时被抑制，不重复触发；只挂 `onContextMenu` 时移动端长按照常触发它。
- 主键（button 0 / 触摸 / 笔）才触发 click、长按、滚动拖拽、Slider/Switch/Input 聚焦。单指针：第一根手指/鼠标占用期间，其它 pointerId 的事件忽略。没有双击事件（`onDoubleClick` 写了报错指路），需要自己在 onClick 里记时间间隔。

## overflow 裁剪：clip（v1.3.0）

容器 `Column/Row/View` 加 `clip`（布尔）：子节点绘制**和命中**都裁到容器圆角矩形（`radius` 生效），裁掉的部分点不到、也不挡下层。自己的 background/border/shadow 不被裁（shadow 在裁剪外、border 画在子节点之上）；嵌套 clip 叠加。absolute 子节点同样被祖先 clip 裁（哪怕定位基准在 clip 外），fixed 逃逸 clip。没有 `overflow` prop，写 `overflow="hidden"` 会报错指路 `clip`；ScrollView/ScrollList 本来就裁视口，传 `clip` 报错说明。没开 clip 的容器，探出父框的子节点照常绘制和命中——画得出来就点得到。

```jsx
<Column background="card" radius={16} border shadow clip>
  <Row gap={0}>{/* 航空信条纹通栏贴顶边，圆角外被裁掉 */}</Row>
  <Column padding={16}>{/* 卡片内容 */}</Column>
</Column>
```

## 滚动：ScrollView 与 ScrollList

两种滚动容器，共用同一套手势（滚轮、拖拽、惯性、滚动条）：

- **ScrollList**：虚拟化只画可见行，1000 行不怕。等高行 `rowHeight`；**变高行 `estimatedRowHeight`**（v1.4.0）：未测行用估算高算总高，可见行实测后修正缓存（按行 key + 列表宽），修正不让内容跳。两者同传报错。注意行组件仍会全部展开（renderItem 全跑），虚拟化省的是布局/绘制；renderItem 别做重活。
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

## 导航：Navigator（v1.4.0）

```jsx
function Home(props) {
  return <Button onClick={() => props.navigation.push('detail', { id: 42 })}>详情</Button>
}
function Detail(props) {
  const nav = useNavigation()
  return <Column><Text>id={props.route.params.id}</Text>
    <Button onClick={() => nav.pop()}>返回</Button></Column>
}
<Navigator initial="home" transition="slide" duration={300} hash
           screens={{ home: Home, detail: Detail }} />
```

- 控制器：`push(name, params) / pop() / replace(name, params) / reset(name, params) / canPop() / current()`，页面 props 和 `useNavigation()` 都能拿到；push 未知页名报错并建议最接近的。页面收到 `route={name, params}`。
- **`initial` 只在首帧生效**：挂载后改 `initial` 不会跳页，所以直接报错（v1.4.1 起）——跳页用 `navigation.reset(name)` / `push(name)`，整栈重挂给 `<Navigator>` 换 `key`。
- **`screens` 可动态增删**（v1.4.1 起控制器读最新一份）：登录后注册、按权限加页，新增后立刻能 push；删未显示的页没问题，删**正在显示/保活**的页会报错——先 `reset()/pop()` 离开该页再删。
- **保活语义**：`keepAlive` 默认 true——栈内页面 useSignal 状态与滚动位置按栈帧保留，pop 回去还在；离屏页不展开/不绘制/不跑 useFrame。`keepAlive={false}` 被盖住的页转场后销毁状态。pop/replace 的帧转场后销毁 hook/state。
- 转场 `slide`（推入右滑入、返回反向）/ `fade` / `none`，`duration` 毫秒；减少动态效果时直接切。转场中两页同画、命中只给顶页。
- `hash`：同步 `location.hash`（`#/页名`），浏览器返回键自动 pop；不传不碰地址栏。
- 返回手势：左边缘 24px 内按下右滑超 60px 自动 pop（canPop 时）。

## 文字选中（v1.4.0）

`<Text selectable>` opt-in（默认不可选，不抢点击/滚动）：

- 鼠标/笔拖拽选字（抑制滚动与 click）；触摸拖拽照常滚动，**长按 selectable 文字选词**后拖动扩选（优先于祖先 `onLongPress`）。
- 选区可跨多个 selectable Text（按展开顺序，复制时节点间换行）；高亮按行绘制，wrap 多行照常。
- Ctrl/Cmd+C 复制（Input 聚焦时不劫持）；`app.getSelectionText() / copySelection() / clearSelection()`。
- 点不可选区域清选区。选区是像素级字符映射，省略号截断的非 wrap 文本按原文选。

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

`createApp(canvas, App, options)` 的 options：`dark` 传 `signal<boolean>` 控制深色主题（颜色逐帧插值）；`onStats` 每 600ms 回调 `{fps, paints, visibleRows, renders, layouts}`；`background` 画布底色。返回的 app 有 `destroy() / repaint() / burst(x, y) / stats / getSelectionText() / copySelection() / clearSelection()`。别名 `render(App, canvas)` 也可用。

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
- **绘制绑定快路径（v1.4.0）**：`offsetX/offsetY/opacity/rotate/scale/scaleX/scaleY` 可直接绑 AnimatedValue，paint 时 peek 取值，动画帧**只重绘、不重展开、不重布局**。注意别在组件里 `.get()` 读它（那会订阅、回到整树重渲染）；useFrame 里 `.set()` 写值即可。桩环境实测（100 张卡约 300 节点）：旧时钟-signal 路径 5.41ms/帧（renders/layouts 各 +60），绑定路径 0.47ms/帧（renders/layouts +0），约 11 倍。`app.stats` 有 renders/layouts/paints 计数可自查。
- 其它动画值（改 width/颜色/文案）仍走 signal 整树重展开。没有布局动画（FLIP）、没有手势物理动画。

## 已知限制（如实写）

- **查找/SEO 没有**——canvas 里只有像素。文字选中 v1.4.0 已补（`Text selectable`，见上）。
- **无障碍**：没有给屏幕阅读器的语义树，canvas 里的文字/按钮读屏读不到（Flutter Web 要为此额外维护一棵隐藏 DOM，这个库还没做，认真产品请慎用）。例外是输入框：承接 IME 的隐藏 input 是真 DOM 输入框，聚焦时读屏能读到它的可访问名称（`label`，没传用 `placeholder`）和已输入内容；canvas 元素本身带默认 `aria-label="Canvas 应用界面"`，可自行覆盖。
- **输入框是单行**的，靠隐藏 input 承接 IME；多行编辑、富文本没有。
- **布局是简化 Flexbox**：没有 flex-wrap、百分比尺寸、虚线边框。渐变背景 v1.4.0 已补。绝对定位/fixed 浮层、clip 裁剪、手势事件 v1.3.0 已补（见上文对应章节）；zIndex 只在同父兄弟间排序（fixed 除外），没有 pointerEvents、没有双击/键盘事件。margin 相邻不折叠；flexShrink 默认 0。文字换行按字符切，不做复杂断行规则。
- **滚动只有纵向**；ScrollView 子节点全量布局，长列表请用 ScrollList（等高/变高都虚拟化绘制，但 renderItem 仍全展开）。
- **重渲染是整树展开**：signal 变化会重新跑一遍组件函数（只画可见行，列表不怕长），但别在组件函数里做重计算或副作用。
- **迷你转译器**只覆盖常用 JSX 子集：不支持 TypeScript、正则字面量里别写 `<` 和引号。正式项目请用 esbuild/Vite 编译 JSX。

## 测试

```bash
npm test   # node tests/run.mjs，canvas/document 桩环境，297 项断言
```

## License

MIT © MANSOUL
