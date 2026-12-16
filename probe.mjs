// Prints which WebGL renderer Chrome gets. Exit 2 on a software renderer.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright-core'); // global install, found via NODE_PATH
const b = await chromium.launch({ executablePath: process.env.CHROME, args: process.env.CHROME_ARGS.split(' ') });
const p = await b.newPage();
const r = await p.evaluate(() => {
  const g = document.createElement('canvas').getContext('webgl2');
  if (!g) return 'NO WEBGL';
  const e = g.getExtension('WEBGL_debug_renderer_info');
  return e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER);
});
console.log('GPU ' + r);
await b.close();
process.exit(/swiftshader|llvmpipe|NO WEBGL/i.test(r) ? 2 : 0);
