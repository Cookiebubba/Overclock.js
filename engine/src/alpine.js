import {attribute,mix,texture,vec2,vec3,smoothstep} from "../node_modules/three/build/three.tsl.js"

// Restrict relief shading to broad, tall terrain shells. Ordinary rock
// tiles and pieces with a hand-authored surface recipe keep their chart.
export function mountainLayer(piece){
  if(piece.alpine!==undefined){
    if(typeof piece.alpine!=='boolean')throw TypeError('Expected boolean alpine')
    return piece.alpine
  }
  const [x,y,z]=piece.size??[]
  return piece.layer==='terrain'&&Math.min(x,z)>950&&y>450
}

// Use the existing continuous noise atlas for three length scales, so
// distant geology adds no sampler to the 16-texture pipeline. All terms
// are in metres and independent of mesh tier and camera orientation.
export function alpineRock({p,n,noise,controls,color,active}){
  const cover=attribute('color','vec4').rgb
  const enable=active.mul(controls.distantTerrain)
  const along=p.x.mul(.78).add(p.z.mul(.625))
  const across=p.z.mul(.78).sub(p.x.mul(.625))
  const mass=texture(noise,p.xz.mul(.0015).add(p.y.mul(vec2(.00062,-.00084))))
  const folded=p.y.add(along.mul(.24)).sub(across.mul(.12)).add(mass.r.sub(.5).mul(52))
  const stratum=texture(noise,vec2(along.mul(.0038),folded.mul(.022)))
  const gullies=texture(noise,vec2(across.add(mass.g.mul(26)).mul(.013),p.y.mul(.0027)))
  const ledge=stratum.g.mul(.41).add(gullies.g.mul(.31)).add(mass.b.mul(.28))
  const crag=texture(noise,vec2(along.add(across.mul(.39)).mul(.035),p.y.mul(.013)))
  const erosion=crag.b.sub(.5).mul(.46).add(gullies.b.sub(.5).mul(.28))
  const slope=n.y.add(ledge.sub(.5).mul(.82)).add(erosion)
  const altitude=p.y.add(mass.r.sub(.5).mul(178)).add(gullies.g.sub(.5).mul(81))
  const snowline=altitude.add(controls.snowfall.mul(225))
  const snow=smoothstep(326,550,snowline.add(erosion.mul(144))).mul(smoothstep(.48,.84,slope))
  const grass=cover.g.sub(cover.r).mul(3.2)
  const forest=smoothstep(.4,.75,slope.add(grass)).mul(smoothstep(130,360,altitude).oneMinus())
  const shades=mix(vec3(.105,.142,.19),vec3(.46,.408,.33),smoothstep(.21,.78,mass.r))
  const seam=smoothstep(.1,.82,ledge).mul(.84).add(.51)
  const fissure=smoothstep(.27,.63,crag.g.mul(.57).add(gullies.g.mul(.43)))
  const rock=shades.mul(seam).mul(color.mul(.87).add(.27)).mul(fissure.mul(.78).add(.49))
  const wood=mix(vec3(.008,.016,.018),vec3(.081,.12,.063),smoothstep(.19,.77,crag.b.mul(.55).add(ledge.mul(.45))))
  const ice=vec3(.78,.849,.92).mul(stratum.g.mul(.3).add(.71))
  const alpine=mix(mix(rock,wood,forest),ice,snow)
  // Retain the original painted forest and snow distribution. Avoid
  // multiplying lighting twice where art exports pre-darkened slopes.
  const albedo=mix(color.mul(cover),alpine.mul(cover.mul(.4).add(.62)),enable)
  const bounce=mix(vec3(.011,.018,.032),vec3(.003,.007,.017),controls.twilight)
  return {albedo,sky:bounce.mul(enable).mul(controls.sun).mul(slope.clamp().mul(.5).add(.52))}
}
