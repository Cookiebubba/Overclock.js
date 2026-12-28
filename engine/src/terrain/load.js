// Read cooked terrain: a manifest (terrain.json) and one page per tile,
// written by tools/engine/cook-terrain.js. Pages use the engine's chunk
// codec and are verified against the manifest's hashes.
import {readPage} from '../chunk.js'
import {decodeTile,tileKey} from './tile.js'

// Returns {terrain, load(level, tx, tz), has(level, tx, tz), bytes}.
// `load` suits terrainStream; `bytes` is the packed size of every page.
export async function openTerrain(url,request=fetch){
  const response=await request(url)
  if(!response.ok)throw Error('Missing terrain '+response.status)
  const manifest=await response.json(),base=url.slice(0,url.lastIndexOf('/')+1)
  const pages=new Map(manifest.pages.map(p=>[tileKey(p.level,p.tx,p.tz),p]))
  const terrain=manifest.terrain
  return {terrain,pages,
    bytes:manifest.pages.reduce((sum,p)=>sum+p.packedBytes,0),
    has:(level,tx,tz)=>pages.has(tileKey(level,tx,tz)),
    async load(level,tx,tz){
      const page=pages.get(tileKey(level,tx,tz))
      if(!page)throw Error('No terrain tile '+tileKey(level,tx,tz))
      return decodeTile(terrain,await readPage({url:base+page.url,bytes:page.bytes,hash:page.hash},request))
    }}
}
