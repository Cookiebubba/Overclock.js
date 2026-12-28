import {writeFileSync,readFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'

// Publish the inventory last. Only regular files belong in the tree.
export function sealWebPackage(directory,entry){
  const files={}
  function visit(path){
    for(const item of readdirSync(join(directory,path),{withFileTypes:true})){
      const name=path+item.name
      if(name==='package.json')continue
      if(item.isDirectory())visit(name+'/')
      else if(item.isFile()){
        const data=readFileSync(join(directory,name))
        files[name]={bytes:data.byteLength,hash:createHash('sha256').update(data).digest('hex')}
      }else throw Error('Unexpected package link '+name)
    }
  }
  visit('')
  if(!Object.hasOwn(files,entry))throw Error('Missing web entry point')
  const bytes=Object.values(files).reduce((s,item)=>s+item.bytes,0)
  const manifest={version:1,entry,bytes,files}
  const text=JSON.stringify(manifest,null,2)+'\n'
  writeFileSync(join(directory,'package.json'),text)
  return {manifest,totalBytes:bytes+Buffer.byteLength(text)}
}
