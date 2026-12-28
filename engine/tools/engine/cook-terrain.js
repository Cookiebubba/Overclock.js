// Write terrain tiles as engine pages. Each tile is a TRN1 record
// (src/terrain/tile.js) packed with the chunk codec; terrain.json lists
// them with sizes and hashes, as the texture and cluster cooks do.
// The caller supplies the tiles: any source that can fill a tile frame
// (an authored height map, a procedural recipe, or both) cooks the same
// way. With `levels` above 1 the parents are built here from their
// children, so coarse levels match the fine ones sample for sample.
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {packChunk} from './pack-chunk.js'
import {readPage} from '../../src/chunk.js'
import {decodeTile,encodeTile,parentTile,tileKey,tilesAt} from '../../src/terrain/tile.js'

const digest=data=>createHash('sha256').update(data).digest('hex')

// `tiles` is the level 0 tiles ({level:0, tx, tz, heights, splat,
// places}). `extra` is merged into the manifest for the game's own use.
// Returns the manifest written to <directory>/terrain.json.
export function cookTerrain(directory,terrain,tiles,extra={}){
  mkdirSync(directory,{recursive:true})
  const pages=[],held=new Map(tiles.map(t=>[tileKey(0,t.tx,t.tz),t]))
  let level=tiles
  for(let l=0;l<terrain.levels;l++){
    if(l){
      const [nx,nz]=tilesAt(terrain,l),next=[]
      for(let tz=0;tz<nz;tz++)for(let tx=0;tx<nx;tx++){
        const children=[0,1,2,3].map(q=>held.get(tileKey(l-1,tx*2+(q&1),tz*2+(q>>1)))??null)
        if(!children.some(Boolean))continue
        const parent=parentTile(terrain,children)
        held.set(tileKey(l,tx,tz),parent);next.push(parent)
      }
      level=next
    }
    for(const tile of level){
      const bytes=encodeTile(terrain,tile),packed=packChunk(bytes),url=l+'-'+tile.tx+'-'+tile.tz+'.pak'
      writeFileSync(join(directory,url),packed)
      pages.push({level:l,tx:tile.tx,tz:tile.tz,url,bytes:bytes.byteLength,hash:digest(bytes),
        codec:'shuffle16-deflate',packedBytes:packed.byteLength,places:tile.places?.length??0})
    }
  }
  const manifest={format:'TRN1',...extra,terrain,pages}
  writeFileSync(join(directory,'terrain.json'),JSON.stringify(manifest)+'\n')
  return manifest
}

// Publish only the tiles named by this cook. Reusing a preview directory
// can leave obsolete files beside the current pages. Check the same
// decoded payload the player reads before publishing its manifest.
export async function stageTerrain(source,directory){
  const index=readFileSync(join(source,'terrain.json'))
  const {format,terrain,pages}=JSON.parse(index)
  if(format!=='TRN1'||!Array.isArray(pages)||!pages.length)throw Error('Invalid terrain package')
  const seen=new Set()
  mkdirSync(directory,{recursive:true})
  for(const page of pages){
    const {level,tx,tz,url}=page
    if(![level,tx,tz].every(Number.isSafeInteger)||url!==level+'-'+tx+'-'+tz+'.pak'||
       page.codec!=='shuffle16-deflate'||seen.has(url))throw Error('Invalid terrain page')
    seen.add(url)
    const data=readFileSync(join(source,url))
    if(data.byteLength!==page.packedBytes)throw Error('Wrong terrain page length '+url)
    const tile=decodeTile(terrain,await readPage(page,()=>new Response(data)))
    if(tile.level!==level||tile.tx!==tx||tile.tz!==tz)throw Error('Misplaced terrain tile '+url)
    writeFileSync(join(directory,url),data)
  }
  writeFileSync(join(directory,'terrain.json'),index)
}
