// The table of liquids: one row a liquid, read by everything that deals
// with liquid. The surface shader takes the optical part, the simulation
// the mechanical part, the game the tags and the reactions. Water, mud,
// lava and a potion are the same code with different numbers.
//
// No GPU and no Three in here: it runs in Node and on a server.
//
// Optical (what a metre of it does to light):
//   absorption [r,g,b]  taken away per metre
//   scattering [r,g,b]  turned aside per metre; with absorption this is
//                       the colour of the body where it is deep
//   roughness           of the surface (tar .03: a black mirror)
//   ior                 refractive index (fresnel and how far it bends)
//   emission [r,g,b]    light it gives off; crust 0..1 is how much of the
//                       surface a dark crust hides (lava)
//   foam [r,g,b], foamWidth (metres of depth a contact line shows over),
//   foamTime (seconds foam lingers)
//   waves 0..1          how lively the surface is
// Mechanical (for the simulation):
//   viscosity 0..1 share of the flow lost a step, slope the surface may
//   hold at rest (mud piles up; water does not), density kg/m3
// Game:
//   slows 0..1, burns, conducts, extinguishes

export const LIQUIDS=Object.freeze({
  water:{absorption:[.9,.38,.3],scattering:[.03,.06,.055],roughness:.04,ior:1.333,foam:[.86,.9,.9],foamWidth:.035,foamTime:4,waves:1,
    viscosity:.02,slope:0,density:1000,slows:.3,conducts:true,extinguishes:true},
  mud:{absorption:[20,24,30],scattering:[9,6.5,4.2],roughness:.32,ior:1.4,foam:[.42,.34,.24],foamWidth:.02,foamTime:20,waves:.25,
    viscosity:.6,slope:.12,density:1700,slows:.7,extinguishes:true},
  lava:{absorption:[50,55,60],scattering:[5,3.4,3],roughness:.75,ior:1.5,emission:[5,1.1,.1],crust:.94,foam:[.05,.04,.04],foamWidth:.05,foamTime:60,waves:.12,
    viscosity:.85,slope:.05,density:2600,slows:.8,burns:true},
  tar:{absorption:[90,90,90],scattering:[.6,.55,.5],roughness:.03,ior:1.55,foamWidth:0,waves:.05,
    viscosity:.95,slope:.02,density:1150,slows:.9},
  slime:{absorption:[6,.7,5],scattering:[1.2,4.5,.9],roughness:.12,ior:1.4,foam:[.7,.9,.6],foamWidth:.02,foamTime:30,waves:.2,
    viscosity:.75,slope:.08,density:1100,slows:.6},
  blood:{absorption:[1.6,15,13],scattering:[3.2,.3,.3],roughness:.08,ior:1.35,foam:[.75,.3,.3],foamWidth:.012,foamTime:8,waves:.6,
    viscosity:.1,slope:0,density:1060,slows:.3,conducts:true,extinguishes:true},
  honey:{absorption:[.5,1.9,10],scattering:[.9,.55,.1],roughness:.05,ior:1.49,foamWidth:0,waves:.08,
    viscosity:.9,slope:.03,density:1420,slows:.85},
  potion:{absorption:[3.2,6,.8],scattering:[1.4,.4,3],roughness:.06,ior:1.36,emission:[.35,.08,1.1],foam:[.8,.7,1],foamWidth:.02,foamTime:6,waves:.7,
    viscosity:.05,slope:0,density:1020,slows:.3,conducts:true}
})

// Kinds of natural water, as measured: what a metre takes away and turns
// aside, red, green, blue. Clear water takes the red first (Pope and Fry
// 1997: 0.34, 0.057, 0.009 a metre at 650, 550, 450 nm); dissolved plant
// matter takes the blue (so forest water is tea brown); rock flour and silt
// scatter all colours about alike (so a glacier's river is grey-green
// milk, and a mountain river with a little of both is clear grey-green). Spread into a row: {...LIQUIDS.water, ...WATERS.alpine}.
export const WATERS=Object.freeze({
  clear:{absorption:[.36,.07,.03],scattering:[.02,.03,.04]},
  alpine:{absorption:[.42,.13,.2],scattering:[.05,.065,.045]},
  glacial:{absorption:[.42,.12,.14],scattering:[.3,.34,.3]},
  lake:{absorption:[.45,.1,.12],scattering:[.06,.09,.08]},
  forest:{absorption:[.5,.45,1.4],scattering:[.1,.09,.05]},
  sea:{absorption:[.4,.07,.03],scattering:[.03,.05,.07]}
})

// When two liquids meet: what the place where they touch becomes (a liquid,
// 'crust' for the solid layer, or null: they only mix) and the event the
// game hears. Order does not matter.
export const REACTIONS=Object.freeze([
  ['lava','water',{gives:'crust',event:'steam'}],
  ['lava','mud',{gives:'crust',event:'steam'}],
  ['lava','blood',{gives:'crust',event:'steam'}],
  ['lava','potion',{gives:'crust',event:'steam'}],
  ['lava','slime',{gives:'crust',event:'smoke'}],
  ['lava','tar',{gives:'lava',event:'ignite'}],
  ['lava','honey',{gives:'crust',event:'smoke'}],
  ['water','mud',{gives:'mud',event:null}]
])

export const LIQUID_FLOATS=20
const BLANK={absorption:[1,1,1],scattering:[0,0,0],roughness:.05,ior:1.333,emission:[0,0,0],crust:0,foam:[.9,.9,.9],foamWidth:0,foamTime:4,waves:1,
  viscosity:0,slope:0,density:1000,slows:0,burns:false,conducts:false,extinguishes:false}
const triple=(v,label)=>{
  if(!Array.isArray(v)||v.length!==3||v.some(x=>!Number.isFinite(x)||x<0))throw RangeError('Expected three numbers from 0 for '+label)
  return v.slice()
}
const within=(v,lo,hi,label)=>{
  if(!Number.isFinite(v)||v<lo||v>hi)throw RangeError('Invalid '+label)
  return v
}

export function liquidTable(liquids=LIQUIDS,reactions=REACTIONS){
  const names=Object.keys(liquids)
  if(!names.length||names.length>255)throw RangeError('Expected 1 to 255 liquids')
  const rows=names.map(name=>{
    const r={...BLANK,...liquids[name],name}
    for(const k of ['absorption','scattering','emission','foam'])r[k]=triple(r[k],name+'.'+k)
    within(r.roughness,0,1,name+'.roughness');within(r.ior,1,2.8,name+'.ior');within(r.crust,0,1,name+'.crust')
    within(r.waves,0,1,name+'.waves');within(r.viscosity,0,1,name+'.viscosity');within(r.slope,0,4,name+'.slope')
    within(r.density,1,30000,name+'.density');within(r.slows,0,1,name+'.slows');within(r.foamWidth,0,2,name+'.foamWidth')
    if(r.absorption.every((a,i)=>a+r.scattering[i]===0))throw RangeError(name+' neither absorbs nor scatters')
    return Object.freeze(r)
  })
  const index=name=>{
    const i=typeof name==='number'?name:names.indexOf(name)
    if(!Number.isInteger(i)||i<0||i>=rows.length)throw RangeError('Unknown liquid '+name)
    return i
  }
  const met=new Map()
  for(const [a,b,what] of reactions){
    const i=index(a),j=index(b)
    if(what.gives!==null&&what.gives!=='crust')index(what.gives)
    met.set(Math.min(i,j)*256+Math.max(i,j),Object.freeze({gives:what.gives??null,event:what.event??null}))
  }
  const api={
    names,rows,index,
    row:name=>rows[index(name)],
    // What happens where a meets b; null when they only mix.
    meets(a,b){
      const i=index(a),j=index(b)
      return i===j?null:met.get(Math.min(i,j)*256+Math.max(i,j))??null
    },
    // Share of the light that gets through `metres` of it, per channel.
    transmittance(name,metres){
      const r=rows[index(name)]
      return r.absorption.map((a,i)=>Math.exp(-(a+r.scattering[i])*Math.max(0,metres)))
    },
    // The colour the body itself has where it is deep, per unit of light on it.
    albedo(name){
      const r=rows[index(name)]
      return r.absorption.map((a,i)=>r.scattering[i]/(a+r.scattering[i]))
    },
    // What is seen looking through `metres` of it at something of colour
    // `behind`, under `light`. The surface shader does the same sum.
    colour(name,metres,{behind=[0,0,0],light=[1,1,1]}={}){
      const through=api.transmittance(name,metres),body=api.albedo(name)
      return through.map((t,i)=>behind[i]*t+body[i]*light[i]*(1-t))
    },
    // Rows as floats for a shader, five groups of four: absorption,
    // roughness; scattering, ior; emission, crust; foam, foamWidth; waves,
    // foamTime, viscosity, slope.
    pack(into=new Float32Array(rows.length*LIQUID_FLOATS)){
      rows.forEach((r,i)=>into.set([...r.absorption,r.roughness,...r.scattering,r.ior,...r.emission,r.crust,...r.foam,r.foamWidth,
        r.waves,r.foamTime,r.viscosity,r.slope],i*LIQUID_FLOATS))
      return into
    },
    // The look of the same liquid in a closed vessel (liquid-material.js):
    // its colour through a finger of it and through a hand of it.
    vessel(name,{light=[1,1,1],behind=[.5,.5,.5]}={}){
      const r=rows[index(name)],hex=c=>c.reduce((h,v)=>h*256+Math.round(255*Math.min(1,Math.max(0,v))**(1/2.2)),0)
      return {color:hex(api.colour(name,.02,{behind,light})),deep:hex(api.colour(name,.12,{behind,light})),foam:hex(r.foam),
        roughness:r.roughness,glow:Math.max(...r.emission)>0?Math.min(4,Math.max(...r.emission)):0}
    }
  }
  return Object.freeze(api)
}

// Dye is a colour carried with the liquid, mixed by volume, in whole
// numbers so every machine gets the same shade. Colours are [r,g,b] 0..255,
// volumes whole numbers; the result rounds half up.
export function mixDye(a,volumeA,b,volumeB){
  const total=volumeA+volumeB
  if(!Number.isInteger(volumeA)||!Number.isInteger(volumeB)||volumeA<0||volumeB<0)throw RangeError('Expected whole volumes from 0')
  if(total===0)return [0,0,0]
  return a.map((v,i)=>Math.floor((v*volumeA+b[i]*volumeB+Math.floor(total/2))/total))
}
