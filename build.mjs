import { build } from 'esbuild'
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs'
mkdirSync('dist', { recursive: true })
const worker = await build({
  entryPoints: ['src/sim-worker.ts'],
  bundle: true,
  minify: true,
  write: false,
  target: 'es2022',
})
const r = await build({
  entryPoints: ['src/app.tsx'],
  bundle: true,
  minify: true,
  write: false,
  target: 'es2022',
  legalComments: 'inline',
  define: {
    'process.env.NODE_ENV': '"production"',
    __SIM_WORKER__: JSON.stringify(worker.outputFiles[0].text),
  },
})
const css = readFileSync('src/style.css', 'utf8')
const notices = ['three', 'react', 'react-dom', 'scheduler', 'fflate']
  .map((p) => p + '\n' + readFileSync('node_modules/' + p + '/LICENSE', 'utf8'))
  .join('\n')
const content =
  '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src blob: data:; media-src blob:; worker-src blob:"><title>Redstone Lens</title><style>' +
  css +
  '</style></head><body><div id="root"></div><script>' +
  r.outputFiles[0].text.replace(/<\\?\/script/gi, '<\\/script') +
  '</script><!--\n' +
  readFileSync('LICENSE', 'utf8') +
  '\n' +
  notices.replaceAll('--', '- -') +
  '--></body></html>'
writeFileSync('dist/Redstone-Lens.html', content)
console.log('Redstone-Lens.html', Buffer.byteLength(content), 'bytes')
await build({
  entryPoints: ['api/lens.mjs'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  outfile: 'dist/lens.mjs',
  legalComments: 'inline',
  footer: { js: '/*\n' + readFileSync('node_modules/fflate/LICENSE', 'utf8') + '\n*/' },
})
for (const file of ['lens-cli.mjs', 'door-report.mjs', 'lens.d.mts', 'example.mjs'])
  copyFileSync('api/' + file, 'dist/' + file)
