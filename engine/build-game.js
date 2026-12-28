import {constants,copyFileSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,renameSync,rmSync} from 'node:fs'
import {dirname,isAbsolute,join,relative,resolve,sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {sealWebPackage} from './tools/engine/web-package.js'

const root=resolve(fileURLToPath(new URL('../',import.meta.url)))

// lstat on a leaf alone would still follow junctions on its way there.
function inspect(file,checked=new Map()){
  if(checked.has(file))return checked.get(file)
  const parent=dirname(file)
  if(parent!==file)inspect(parent,checked)
  const stat=lstatSync(file,{throwIfNoEntry:false})
  if(stat?.isSymbolicLink()||stat?.isFile()&&stat.nlink>1)throw Error('Unexpected link '+file)
  checked.set(file,stat)
  return stat
}

// Share the exact same public tree with the development server. Only the
// game's public assets go under game/. Authoring inputs can live outside it.
export function webFiles(){
  const list=join(root,'engine/web-files.json'),checked=new Map(),files=new Map()
  if(!inspect(list,checked)?.isFile())throw Error('Missing runtime file list')
  const runtime=JSON.parse(readFileSync(list,'utf8'))
  function visit(path){
    if(!path || path.includes('\\') || path.includes(':') || path.split('/').some(p=>!p||p.startsWith('.')))
      throw Error('Invalid web path '+path)
    const file=join(root,path),stat=inspect(file,checked)
    if(!stat)throw Error('Missing web file '+path)
    if(stat.isFile())files.set('/'+path,file)
    else if(stat.isDirectory()){
      for(const name of readdirSync(file).sort())visit(path+'/'+name)
    }else throw Error('Unexpected link in game '+path)
  }
  for(const path of ['index.html','game','LICENSE','THIRD_PARTY.md',...runtime])visit(path)
  if(!files.has('/game/main.js'))throw Error('Missing game/main.js')
  return files
}

function outputPath(out,files){
  const target=resolve(root,out)
  // Check the nearest existing parent too. Short names on Windows can
  // otherwise alias a source folder even when the new leaf does not exist.
  const checked=new Map()
  inspect(target,checked)
  let existing=target
  while(!checked.get(existing)&&existing!==dirname(existing))existing=dirname(existing)
  const canonical=resolve(realpathSync.native(existing),relative(existing,target))
  const sources=new Set(['engine','game','node_modules'])
  for(const url of files.keys())sources.add(url.split('/')[1].toLowerCase())
  const first=relative(root,canonical).split(sep)[0].toLowerCase()
  const back=relative(canonical,root)
  const containsProject=!isAbsolute(back)&&back!=='..'&&!back.startsWith('..'+sep)
  if(containsProject||sources.has(first))
    throw Error('Output overlaps game or engine sources: '+target)
  return target
}

// Only replace empty folders or the exact result of sealWebPackage.
// Reconstruct the seal without writing into the existing site.
function previousBuild(directory){
  const stat=inspect(directory)
  if(!stat)return false
  function reject(path){
    throw Error('Unmanaged or edited output '+join(directory,path)+'. Choose an empty directory.')
  }
  if(!stat.isDirectory())reject('')
  if(!readdirSync(directory).length)return true
  const inventory=join(directory,'package.json')
  if(!inspect(inventory)?.isFile())reject('package.json')
  const text=readFileSync(inventory,'utf8')
  let prior
  try{prior=JSON.parse(text)}catch{reject('package.json')}
  const files={}
  let bytes=0
  function visit(prefix){
    const names=readdirSync(join(directory,prefix),{withFileTypes:true})
    if(!names.length)reject(prefix)
    for(const item of names){
      const path=prefix+item.name,file=join(directory,path)
      if(item.isDirectory()){visit(path+'/');continue}
      if(!item.isFile()||lstatSync(file).nlink>1)throw Error('Unexpected output link '+file)
      if(path==='package.json')continue
      const data=readFileSync(file),hash=createHash('sha256').update(data).digest('hex')
      if(prior?.files?.[path]?.hash!==hash)reject(path)
      files[path]={bytes:data.length,hash}
      bytes+=data.length
    }
  }
  visit('')
  if(!files['index.html']||!files['game/main.js']||
    text!==JSON.stringify({version:1,entry:'index.html',bytes,files},null,2)+'\n')reject('package.json')
  return true
}

// Static ES modules keep their worker and Wasm paths. Assemble a fresh
// sibling tree so a case-only asset rename also takes effect on Windows.
export function buildGame({out='dist'}={}){
  const files=webFiles(),destination=outputPath(out,files)
  const parent=dirname(destination)
  mkdirSync(parent,{recursive:true})
  const work=mkdtempSync(join(parent,'.site-')),stage=join(work,'next'),backup=join(work,'previous')
  let saved=false
  try{
    for(const [url,file] of files){
      const target=join(stage,url)
      mkdirSync(dirname(target),{recursive:true})
      copyFileSync(file,target,constants.COPYFILE_EXCL)
    }
    const result=sealWebPackage(stage,'index.html')
    if(previousBuild(destination)){
      renameSync(destination,backup)
      saved=true
    }
    try{renameSync(stage,destination)}catch(error){
      if(saved){renameSync(backup,destination);saved=false}
      throw error
    }
    saved=false
    return result
  }finally{
    // A failed rollback must leave the previous site recoverable.
    if(!saved)rmSync(work,{recursive:true,maxRetries:4})
  }
}
