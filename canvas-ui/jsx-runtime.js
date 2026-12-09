// esbuild / Vite automatic JSX runtime 垫片：
//   esbuild app.jsx --bundle --jsx=automatic --jsx-import-source=./canvas-ui
//   Vite: esbuild: { jsx: 'automatic', jsxImportSource: './canvas-ui' }
export { jsx, jsxs, Fragment } from '../canvas-ui.js';
