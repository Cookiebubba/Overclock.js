// 128 bits of a text or of a typed array, as 32 hexadecimal digits
// (MurmurHash3's way of mixing, a letter or a word at a time). For telling
// them apart, not for keeping secrets.
export function textSum(text){
  let a=1779033703,b=3144134277,c=1013904242,d=2773480762
  for(let i=0;i<text.length;i++){
    const k=text.charCodeAt(i)
    a=b^Math.imul(a^k,597399067)
    b=c^Math.imul(b^k,2869860233)
    c=d^Math.imul(c^k,951274213)
    d=a^Math.imul(d^k,2716044179)
  }
  return digits(a,b,c,d)
}
export function arraySum(array){
  const {buffer,byteOffset:at,byteLength:n}=array,words=at%4||n%4?new Uint8Array(buffer,at,n):new Uint32Array(buffer,at,n/4)
  let a=1779033703,b=3144134277,c=1013904242,d=2773480762^n
  for(let i=0;i<words.length;i++){
    const k=words[i]
    a=b^Math.imul(a^k,597399067)
    b=c^Math.imul(b^k,2869860233)
    c=d^Math.imul(c^k,951274213)
    d=a^Math.imul(d^k,2716044179)
  }
  return digits(a,b,c,d)
}
function digits(a,b,c,d){
  a=Math.imul(c^a>>>18,597399067)
  b=Math.imul(d^b>>>22,2869860233)
  c=Math.imul(a^c>>>17,951274213)
  d=Math.imul(b^d>>>19,2716044179)
  a^=b^c^d
  return [a,b^a,c^a,d^a].map(v=>(v>>>0).toString(16).padStart(8,'0')).join('')
}
