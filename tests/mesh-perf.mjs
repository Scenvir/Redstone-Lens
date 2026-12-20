// Compare the same geometry arrays and local block update across releases.
// No WebGL draw or simulation time is included in these measurements.
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { resolve, basename } from 'node:path'
const [jar, root = '../lens_final_test'] = process.argv.slice(2)
const files = readdirSync(root, { recursive: true })
  .filter((f) => /^(320FTL-BED|960FTL-HyperPro|TOAS.*)\.litematic$/.test(basename(f)))
  .sort()
assert.equal(files.length, 3)
const code = (
  await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
 import { Group } from 'three'
 import { decode } from './src/litematic'
 import { Pack } from './src/assets'
 import { assemble, clear } from './src/mesh'
 import { LiveMesh } from './src/live-mesh'
 const bytes=async f=>new Uint8Array(await f.arrayBuffer())
 window.bench=async files=>{
   const data=decode(await bytes(files[0]),files[0].name)
   const result=[]
   for(const pack of [undefined, new Pack('local',await bytes(files[1]))]){
     if(pack) await pack.prepare(data.parts)
     const root=new Group()
     const t=performance.now()
     assemble(root,data.parts,{lo:data.min,hi:data.max,entities:true,invisible:true},pack,undefined,undefined,true)
     const buffers=new Set()
     let faces=0
     for(const m of root.children){
       faces+=m.geometry.index.count/6
       for(const attr of [m.geometry.index,...Object.values(m.geometry.attributes)]) buffers.add(attr.array.buffer)
     }
     result.push({model:pack?'JAR':'basic',parts:data.parts.length,faces,meshes:root.children.length,
        MiB:+([...buffers].reduce((n,b)=>n+b.byteLength,0)/1048576).toFixed(2),buildMs:Math.round(performance.now()-t)})
     clear(root)
     pack?.dispose()
   }
   return result
 }
 window.update=async file=>{
   const parts=Array.from({length:384},(_,i)=>({kind:'block',id:'minecraft:redstone_lamp',state:{lit:'false'},pos:[i%16,0,Math.floor(i/16)],items:[]}))
   const f={lo:[0,0,0],hi:[15,0,23],entities:true}
   const pack=new Pack('local',await bytes(file))
   await pack.prepare(parts,true)
   const root=new Group()
   const live=new LiveMesh(root,parts,f,pack,new Set())
   const original=new Set()
   root.traverse(m=>{if(m.geometry)original.add(m.geometry)})
   const times=[]
   for(let i=0;i<45;i++){
     const start=performance.now()
     for(let j=0;j<10;j++){
       const p=parts[170]
       p.state={lit:j%2?'true':'false'}
       live.update([p],f)
     }
     if(i>=5)times.push((performance.now()-start)/10)
   }
   let replaced=0
   root.traverse(m=>{if(m.geometry&&!original.has(m.geometry))replaced+=m.geometry.index.count/6})
   times.sort((a,b)=>a-b)
   clear(root)
   pack.dispose()
   return {replacedQuads:replaced,medianMs:times[20],p95Ms:times[37]}
 }
 `,
    },
    bundle: true,
    write: false,
  })
).outputFiles[0].text
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  for (const name of files) {
    const p = await browser.newPage()
    await p.setContent('<input type="file" multiple>')
    await p.addScriptTag({ content: code })
    const input = p.locator('input')
    await input.setInputFiles([resolve(root, name), jar])
    const rows = await input.evaluate((el) => window.bench(el.files))
    console.log(basename(name), JSON.stringify(rows))
    assert(rows.every((x) => x.faces > 0 && x.MiB > 0))
    if (name === files.at(-1))
      console.log('1 of 384 lamps', await input.evaluate((el) => window.update(el.files[1])))
    await p.close()
  }
} finally {
  await browser.close()
}
