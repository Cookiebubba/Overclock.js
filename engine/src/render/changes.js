// What has changed, for whoever keeps a picture of the world, such as the
// maps of the sun's shadows (shadow-rolling.js). A part of the world that
// follows the eye answers its update with one of these:
//
//   false         nothing
//   'walked'      only where the eye is, and with that what eases away, sinks
//                 in or takes another level by its distance
//   [Box3, ...]   something came, went or took another shape in there, near
//                 enough to be seen. The eye may have walked too. A box that
//                 has `leap` set: by so much that its old shadow must not be
//                 seen with it, as when coarse ground gives way after a jump
//   true          something, and nobody knows where
export const together=(a,b)=>!a||!b?a||b||false:a===true||b===true?true:a==='walked'?b:b==='walked'?a:[...a,...b]
