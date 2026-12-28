// Where the levels of the global field stand, and when they have to move.

// Where level l sits around a centre: snapped to `snap` voxels of the
// level so that a moving centre re-uses samples (and to whole irradiance
// probes: snap must be a multiple of PROBE_STEP in light-wgsl.js).
export function levelOrigin(centre,l,{voxel,size,snap=8}){
  const w=voxel*2**l,s=w*snap
  return [...centre.map(c=>Math.round(c/s)*s-size/2*w),w]
}
// Whether a level placed at `origin` should move to follow `centre`: only
// once the centre is `slack` snaps from the middle, so that standing on a
// snap boundary does not rebuild the level back and forth.
export function levelDue(centre,origin,{size,snap=8,slack=0.75}){
  const w=origin[3]
  return centre.some((c,a)=>Math.abs(c-(origin[a]+size/2*w))>slack*snap*w)
}

// What has to be written of a level at `origin` when something in a box of the
// world, [x0, y0, z0, x1, y1, z1], has changed, which is written into the field
// up to `grow` voxels around that box: {base, count} in voxels, in whole
// workgroups of four; null if the level holds none of it. A step of the
// relaxation adds at least a voxel to a distance and the field knows none above
// fourteen, so no voxel further off than `relax` has its value from there.
export function partOf(box,[ox,oy,oz,w],size,{grow=1,relax=14}={}){
  const base=[0,0,0],count=[0,0,0]
  for(let a=0;a<3;a++){
    const o=[ox,oy,oz][a],first=Math.floor((box[a]-o)/w-grow)-relax,last=Math.floor((box[3+a]-o)/w+grow)+relax
    if(!(last>=0&&first<size))return null
    base[a]=Math.max(0,first)&~3
    count[a]=Math.min(size,(Math.min(size-1,last)+4)&~3)-base[a]
  }
  return {base,count}
}

// How long a level can stay where it is, and where the centre will be then,
// judged by how it has moved in the last calls.
export function foresight({voxel,size,snap=8,slack=.75}){
  const pace=[0,0,0]
  let at=null
  return {
    see(centre){
      // What goes further than a snap of the finest level at once has jumped.
      const jumped=!at||centre.some((c,a)=>Math.abs(c-at[a])>snap*voxel)
      for(let a=0;a<3;a++)pace[a]=jumped?0:pace[a]+(centre[a]-at[a]-pace[a])*.25
      at=[...centre]
    },
    // Calls until a level at `origin` is due; 0 if it is, Infinity if it never is at this pace.
    left(origin){
      const w=origin[3]
      let least=Infinity
      for(let a=0;a<3;a++){
        const off=at[a]-(origin[a]+size/2*w),room=slack*snap*w-(pace[a]<0?-off:off)
        if(Math.abs(off)>slack*snap*w)return 0
        if(Math.abs(pace[a])>1e-6)least=Math.min(least,room/Math.abs(pace[a]))
      }
      return least
    },
    // The centre after that many calls.
    then:calls=>at.map((c,a)=>c+(pace[a]&&pace[a]*calls*1.0001))
  }
}
