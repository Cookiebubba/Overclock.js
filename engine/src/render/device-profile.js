const MiB=1024**2
const tiers={
  dedicated:{gpu:4096,cpu:1024,upload:8,staging:16,slots:3,characters:64},
  unified:{gpu:2048,cpu:768,upload:4,staging:8,slots:2,characters:32},
  compact:{gpu:768,cpu:384,upload:2,staging:8,slots:2,characters:16}
}

// Offline cooks must produce pages readable by every default tier.
export const minStagingBudget=MiB*Math.min(...Object.values(tiers).map(t=>t.staging))

// Planning hints. Do not change the selected preset or infer free memory.
export function deviceProfile(device,override){
  const {vendor='',architecture='',isFallbackAdapter=false}=device.adapterInfo??{}
  const tier=override??(isFallbackAdapter?'compact':vendor==='apple'?'unified':
    vendor==='nvidia'?'dedicated':'compact')
  if(!Object.hasOwn(tiers,tier))throw RangeError('Unknown device profile')
  const {gpu,cpu,upload,staging,slots,characters}=tiers[tier]
  const supported=['bc','astc','etc2'].filter(v=>device.features.has('texture-compression-'+v))
  return {vendor,architecture,tier,isFallbackAdapter,supported,
    gpuBudget:gpu*MiB,cpuBudget:cpu*MiB,uploadBudget:upload*MiB,stagingBudget:staging*MiB,slots,
    // Promoted (full-chain) skin maps above the always-resident tails.
    characterBudget:characters*MiB,
    sharedBudget:tier==='dedicated'?null:(gpu+cpu)*MiB}
}
