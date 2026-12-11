// JSX 开发模式 runtime 垫片（Bun / Babel 等 dev 模式找 jsx-dev-runtime）：
// jsxDEV 签名比 jsx 多 isStaticChildren/source/self 三个调试参数，直接转发。
import { jsx, Fragment } from '../canvas-ui.js';

export function jsxDEV(type, props, key, isStaticChildren, source, self) {
  return jsx(type, props, key);
}
export { Fragment };
