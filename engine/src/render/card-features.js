import {GPUFeatureName} from "../../node_modules/three/src/renderers/webgpu/utils/WebGPUConstants.js"

// Of two values of 64 bits the card keeps the nearer one, by itself. A shader
// that draws without triangles needs it to keep depth and what is there
// together (landscape/cover-raster.js). Three has not heard of it yet.
export const NEAREST='atomic-vec2u-min-max'

// What to ask of a card that has it: all that Three asks for, and ours.
export const cardFeatures=has=>[...Object.values(GPUFeatureName),NEAREST].filter(name=>has.has(name))

// What a card could do besides, that nobody has asked it for.
export const spareFeatures=(card,device)=>[...card.features].filter(name=>!device.features.has(name)).sort()
