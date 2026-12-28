export const sceneTiers={
  dedicated:{
    geometry:'virtual',  // clusters that follow the screen (src/virtual); 'dag' is the cluster DAG with the visibility buffer
    tau:1,               // pixels of projected error
    occlusion:false,
    softwareRaster:0,
    poolBytes:1024*2**20,// cluster page pool
    lighting:'field',
    fieldSize:128,fieldLevels:4,fieldVoxel:0.25,
    probeTile:16,        // pixels between screen probes
    reach:200,           // metres a gather ray travels before the sky
    reflections:'traced',// one mirror ray under roughness 0.5
    volumePhases:4,      // share of irradiance probes updated per frame: 1/n
    volumeAway:4,        // probes out of view update this many times less often
    airRays:16,          // rays of a probe in open air (64 near a surface)
    froxels:[128,72,48]  // fog grid over the view: columns, rows, slices
  },
  unified:{
    geometry:'virtual',tau:1.5,occlusion:false,softwareRaster:0,poolBytes:256*2**20,
    lighting:'field',fieldSize:96,fieldLevels:4,fieldVoxel:0.3125,
    probeTile:24,reach:120,reflections:'probes',volumePhases:8,volumeAway:4,airRays:16,froxels:[96,54,32]
  },
  // Integrated GPUs: the paths that ship today.
  compact:{
    geometry:'lite',
    tau:2,occlusion:false,softwareRaster:0,poolBytes:96*2**20,
    lighting:'probes',
    fieldSize:64,fieldLevels:3,fieldVoxel:0.5,
    probeTile:32,reach:60,reflections:'probes',volumePhases:16,volumeAway:4,airRays:16,froxels:[64,36,24]
  }
}

// `profile` is the result of deviceProfile(); `override` a tier name from
// a query switch. Unknown names fall back to the profile's own tier.
export function sceneTier(profile,override){
  const name=Object.hasOwn(sceneTiers,override??'')?override:profile.tier
  if(!Object.hasOwn(sceneTiers,name))throw RangeError('Unknown scene tier')
  const tier=sceneTiers[name]
  // The page pool never plans for more than a quarter of the device's GPU budget.
  return {name,...tier,poolBytes:Math.min(tier.poolBytes,Math.floor(profile.gpuBudget/4))}
}

// What a world draws with: the setting geo, or with 'auto' what the
// device's class asks for, as far as a world knows it.
export const geometryFor=(geo,tier)=>
  geo!=='auto'?geo:['virtual','dag'].includes(tier.geometry)?tier.geometry:'default'

export const landTiers={
  dedicated:{
    pixels:4,     // a grid cell is about this many pixels wide
    cells:64,     // quads along a patch
    finest:.5,    // no cell or height sample smaller than this, metres
    coarsen:0,    // levels by which the height data is coarser than four samples a cell
    bands:[],     // [[distance, cell]]: beyond a distance, no cell smaller than a size
    slots:576,    // resident height tiles, 0.26 MB each
    detail:{range:320}, // metres from the eye inside which the ground is drawn from its materials (0: only the far colour)
    // Grass and other ground cover: metres between blades nearest the eye, blades along a cell, metres within which
    // every blade stands, and the number of lattices, each twice as sparse and reaching twice as far (0: no cover).
    cover:{spacing:.0625,side:32,near:16,levels:5}
  },
  unified:{pixels:6,cells:64,finest:1,coarsen:0,bands:[],slots:256,detail:{range:160},cover:{spacing:.125,side:32,near:16,levels:4,broad:1.6}},
  compact:{pixels:10,cells:32,finest:2,coarsen:1,bands:[[1500,8],[6000,32]],slots:100,detail:{range:0},cover:{spacing:.25,side:16,near:12,levels:3,broad:2.4}}
}
// `override` is a tier name from a query switch; `custom` replaces
// single dials (a game's own settings menu).
export function landTier(profile,override,custom={}){
  const name=Object.hasOwn(landTiers,override??'')?override:profile.tier
  if(!Object.hasOwn(landTiers,name))throw RangeError('Unknown landscape tier')
  return {name,...landTiers[name],...custom}
}
