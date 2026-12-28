// One contiguous edit in array elements, end exclusive. A view can
// be projected again before the backend uses this attribute. Keep
// every pending edit until the renderer has consumed the ranges.
export function markRange(buffer,start,end){
  if(start>=end)return
  for(const range of buffer.updateRanges){
    start=Math.min(start,range.start)
    end=Math.max(end,range.start+range.count)
  }
  buffer.clearUpdateRanges()
  buffer.addUpdateRange(start,end-start)
  buffer.needsUpdate=true
}
