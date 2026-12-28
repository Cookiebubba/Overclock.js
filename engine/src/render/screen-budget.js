// Keep presentation and all internal render targets on well-defined grids.
// A pixel ceiling is a preset choice. It never follows per-frame fluctuations.
export function screenBudget(profile,preset){
  if(preset==='900p'||preset==='balanced'&&['compact','unified'].includes(profile?.tier))return 1600*900
  return Infinity
}

export function frameExtent(displayWidth,displayHeight,pixelBudget=Infinity){
  if(![displayWidth,displayHeight].every(v=>Number.isSafeInteger(v)&&v>=0)||
     !(pixelBudget===Infinity||Number.isSafeInteger(pixelBudget)&&pixelBudget>0))
    throw RangeError('Invalid screen extent')
  const w=Math.max(1,displayWidth),h=Math.max(1,displayHeight)
  const scale=Math.min(1,Math.sqrt(pixelBudget/(w*h)))
  const width=Math.max(1,Math.min(pixelBudget,Math.floor(w*scale)))
  const height=Math.max(1,Math.min(pixelBudget,Math.floor(h*scale)))
  return {displayWidth,displayHeight,width,height,aspect:w/h}
}

// Display aspect stays fixed when the requested internal grid is rounded.
export function worldExtent(width,height,settings,profile){
  const scale=Number(settings.scale??1)
  if(!Number.isFinite(scale)||scale<=0)throw RangeError('Invalid render scale')
  const frame=frameExtent(Math.round(width*scale),Math.round(height*scale),screenBudget(profile,settings.quality))
  return {...frame,displayWidth:width,displayHeight:height,aspect:Math.max(1,width)/Math.max(1,height)}
}
