import {sin} from '../physics/turns.js'

const smooth=(a,b,v)=>{
  const t=Math.max(0,Math.min(1,(v-a)/(b-a)))
  return t*t*(3-2*t)
}
// The sole of a boot 29 cm long: how far inside of it a place is, metres. z runs
// from its heel to its toe.
const WIDE=[[0,0],[.007,.02],[.028,.033],[.07,.036],[.12,.032],[.16,.034],[.205,.047],[.245,.045],[.272,.034],[.285,.018],[.29,0]]
export function inside(x,z){
  const v=z+.145
  if(v<0||v>.29)return -Math.sqrt(Math.max(0,Math.abs(x)-.02)**2+Math.max(-v,v-.29)**2)
  const i=WIDE.findIndex(([at])=>at>=v),[a,b]=[WIDE[Math.max(0,i-1)],WIDE[Math.max(1,i)]],t=smooth(a[0],b[0],v)
  return Math.min(a[1]+(b[1]-a[1])*t-Math.abs(x-.012*sin(v/.29*Math.PI)),v,.29-v)
}
export const boot=side=>(x,z)=>{
  const d=inside(x*side,z)
  if(d<-.03)return 0
  if(d<0)return -.22*Math.exp(-(((d+.009)/.009)**2))*smooth(0,-.004,d)
  return smooth(0,.012,d)*bootPressure(x,z,d)
}
export function bootPressure(x,z,d){
  // Bars across the sole, a groove around it, none under the arch.
  const bar=smooth(.28,.42,Math.abs(((z+.004*sin(x*70))/.017%1+1)%1-.5)),flat=smooth(.028,.012,Math.abs(z+.012)),rim=smooth(.010,.007,d)
  return (1-.3*Math.max(bar*(1-flat)*(1-rim),0)-.12*flat)
}
// A tyre 21 cm wide, z along the way it rolls.
export const tyre=(x,z)=>{
  const d=.105-Math.abs(x)
  if(d<-.035)return 0
  if(d<0)return -.3*Math.exp(-(((d+.012)/.011)**2))*smooth(0,-.004,d)
  return smooth(0,.014,d)*tyrePressure(x,z)
}
export function tyrePressure(x,z){
  const lug=((z+Math.abs(x)*.6)/.034%1+1)%1,row=smooth(.004,.007,Math.abs(Math.abs(x)-.036)),deep=smooth(.12,.2,lug)*smooth(.88,.8,lug)*row
  return .62+.38*deep
}
