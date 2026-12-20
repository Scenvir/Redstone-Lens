import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
// Diagnostic only. Reuse the same mesh for both projections and wait for
// pixel completion to avoid timing only the submission of queued commands.
const code = (
  await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
 import * as T from 'three'
 import {decode} from './src/litematic'
 import {Pack} from './src/assets'
 import {assemble,clear} from './src/mesh'
 window.testView=async files=>{
  const read=async f=>new Uint8Array(await f.arrayBuffer())
  const data=decode(await read(files[0]),files[0].name)
  const pack=new Pack(files[1].name,await read(files[1]))
  await pack.prepare(data.parts)
  const world=new T.Scene()
  assemble(world,data.parts,{lo:data.min,hi:data.max,entities:true,invisible:true},pack)
  const renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true,alpha:true})
  renderer.setSize(960,540)
  const gl=renderer.getContext(), px=new Uint8Array(4)
  const a=960/540,fov=70,dist=8,h=dist*Math.tan(fov*Math.PI/360)
  const cameras=[new T.OrthographicCamera(-h*a,h*a,h,-h,.05,512),new T.PerspectiveCamera(fov,a,.05,512)]
  const target=data.parts.length<100?[6,1,2]:[8,76,267]
  const results=[]
  const stats=v=>{v.sort((a,b)=>a-b);return [v[Math.floor(v.length/2)],v[Math.ceil(v.length*.95)-1]]}
  // Repack the very same quads by section without changing the simulation.
  // Also measure a short view distance separately from batching.
  const split=width=>{
   const sections=new T.Scene()
   for(const mesh of world.children){
    const bins=new Map()
    mesh.userData.parts.forEach((p,i)=>{
      const k=p.pos.map(n=>Math.floor(n/width)).join()
      if(!bins.has(k))bins.set(k,[])
      bins.get(k).push(i)
    })
    for(const list of bins.values()){
      const g=new T.BufferGeometry()
      for(const [key,attr] of Object.entries(mesh.geometry.attributes)){
        const stride=attr.itemSize*4
        const array=new attr.array.constructor(stride*list.length)
        list.forEach((n,i)=>array.set(attr.array.subarray(n*stride,(n+1)*stride),i*stride))
        g.setAttribute(key,new T.BufferAttribute(array,attr.itemSize,attr.normalized))
      }
      g.setIndex(new T.BufferAttribute(mesh.geometry.index.array.subarray(0,list.length*6),1))
      sections.add(new T.Mesh(g,mesh.material))
    }
   }
   return sections
  }
  const nearCam=new T.PerspectiveCamera(fov,a,.05,64)
  for(const [camera,section] of [[cameras[0],0],[cameras[1],0],[cameras[1],16],[cameras[1],32],[cameras[1],64],[nearCam,32]]){
    const scene=section?split(section):world
    const times=[],pick=[]
    for(let i=-5;i<24;i++){
      const x=target[0]+i/12
      const start=performance.now()
      camera.position.set(x,target[1]+2,target[2]+Math.sqrt(dist*dist-4))
      camera.lookAt(x,target[1],target[2])
      renderer.render(scene,camera)
      gl.readPixels(480,270,1,1,gl.RGBA,gl.UNSIGNED_BYTE,px)
      const end=performance.now()
      const ray=new T.Raycaster()
      ray.setFromCamera(new T.Vector2(),camera)
      ray.far=camera.far
      ray.intersectObjects(scene.children,false)
      if(i>=0){times.push(end-start);pick.push(performance.now()-end)}
    }
    results.push({type:camera.type,section,far:camera.far,parts:data.parts.length,triangles:renderer.info.render.triangles,calls:renderer.info.render.calls,render:stats(times),pick:stats(pick)})
    if(section){for(const mesh of scene.children)mesh.geometry.dispose();scene.clear()}
  }
  clear(world);pack.dispose();renderer.dispose()
  return results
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
  const page = await browser.newPage()
  await page.setContent('<input type="file" multiple>')
  await page.addScriptTag({ content: code })
  for (const name of ['clock', 'MCIMG-11771']) {
    const input = page.locator('input')
    await input.setInputFiles([process.argv[2] + '/' + name + '.litematic', process.argv[3]])
    const result = await input.evaluate((el) => window.testView(el.files))
    console.log(name, JSON.stringify(result))
    assert.ok(result.every((x) => x.triangles > 0))
  }
} finally {
  await browser.close()
}
