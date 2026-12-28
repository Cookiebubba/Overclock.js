//! One-subset BC7. The JS reference defines the evaluation and tie order.
//! No allocation, threading, host calls or fast-math in the block kernel.

const W4: [u32; 16] = [0, 4, 9, 13, 17, 21, 26, 30, 34, 38, 43, 47, 51, 55, 60, 64];
const W2: [u32; 4] = [0, 21, 43, 64];
type Block = [[f64; 4]; 16];

// Math.round ties go up. Adding 0.5 rounds the float immediately below
// 0.5 up to 1.0, so handle that first interval separately.
#[inline]
fn quantize(v: f64, limit: u32) -> u32 {
    if v < 0.5 {
        0
    } else {
        ((v + 0.5) as u32).min(limit)
    }
}

struct Fit<const N: usize> {
    lo: [u32; N],
    hi: [u32; N],
    indices: u64,
    error: f64,
}

// Keep the endpoint pair and anchor bit canonical before packing. The
// omitted high bit of the first index always becomes zero after inversion.
fn fit<const N: usize, const SCORE: bool>(
    block: &Block,
    channels: [usize; N],
    weights: &[f64; 4],
) -> Fit<N> {
    let w = channels.map(|c| weights[c]);
    let mut pixels = [[0.0; N]; 16];
    let mut sum = [0.0; N];
    let mut squares = [0.0; N];
    for (dst, src) in pixels.iter_mut().zip(block) {
        for j in 0..N {
            let v = src[channels[j]];
            dst[j] = v;
            sum[j] += v;
            squares[j] += v * v;
        }
    }
    let mean = sum.map(|x| x / 16.0);
    let mut pivot = 0;
    let mut best = -1.0;
    for j in 0..N {
        let variance = (squares[j] - sum[j] * mean[j]) * w[j];
        if variance > best {
            best = variance;
            pivot = j;
        }
    }
    let mut axis = [0.0; N];
    axis[pivot] = 1.0;
    if N > 1 && best > 0.0 {
        for _ in 0..2 {
            let mut next = [0.0; N];
            for p in &pixels {
                let mut q = 0.0;
                for j in 0..N {
                    q += axis[j] * (p[j] - mean[j]) * w[j];
                }
                for j in 0..N {
                    next[j] += q * (p[j] - mean[j]);
                }
            }
            axis = next;
        }
    }
    let mut norm = 0.0;
    for j in 0..N {
        norm += axis[j] * axis[j] * w[j];
    }
    let (mut min, mut max) = (f64::INFINITY, f64::NEG_INFINITY);
    for p in &pixels {
        let mut dot = 0.0;
        for j in 0..N {
            dot += (p[j] - mean[j]) * axis[j] * w[j];
        }
        min = min.min(dot);
        max = max.max(dot);
    }
    let mut lo = [0.0; N];
    let mut hi = [0.0; N];
    for j in 0..N {
        lo[j] = mean[j] + axis[j] * min / norm;
        hi[j] = mean[j] + axis[j] * max / norm;
    }

    let bits = if N == 4 { 4 } else { 2 };
    let steps = (1 << bits) - 1;
    let mut indices = 0u64;
    let mut error = 0.0;
    for pass in 0..3 {
        if pass == 2 {
            for end in [&mut lo, &mut hi] {
                let bytes = end.map(|v| quantize(v, 255));
                if N == 4 {
                    let mut vote = 0.0;
                    for j in 0..N {
                        vote += if bytes[j] & 1 == 1 { w[j] } else { -w[j] };
                    }
                    let parity = (vote >= 0.0) as u8 as f64;
                    for v in end {
                        *v = quantize((*v - parity) * 0.5, 127) as f64 * 2.0 + parity;
                    }
                } else {
                    for j in 0..N {
                        let v = bytes[j];
                        end[j] = if N == 1 { v } else { (v & 254) | (v >> 7) } as f64;
                    }
                }
            }
        }
        let mut sq = 0.0;
        for j in 0..N {
            axis[j] = (hi[j] - lo[j]) * w[j];
            sq += (hi[j] - lo[j]) * axis[j];
        }
        let scale = if sq > 0.0 { steps as f64 / sq } else { 0.0 };
        let mut next = [0.0; N];
        let (mut t1, mut t2) = (0.0, 0.0);
        for (i, p) in pixels.iter().enumerate() {
            let mut dot = 0.0;
            for j in 0..N {
                dot += (p[j] - lo[j]) * axis[j];
            }
            let index = quantize(dot * scale, steps) as usize;
            let t = if N == 4 { W4[index] } else { W2[index] };
            if pass == 2 {
                indices |= (index as u64) << (bits * i);
                if SCORE {
                    for j in 0..N {
                        let value = (lo[j] as u32 * (64 - t) + hi[j] as u32 * t + 32) >> 6;
                        let delta = p[j] - value as f64;
                        error += delta * delta * w[j];
                    }
                }
            } else {
                t1 += t as f64;
                t2 += (t * t) as f64;
                for j in 0..N {
                    next[j] += p[j] * t as f64;
                }
            }
        }
        let det = 16.0 * t2 - t1 * t1;
        if det > 0.0 {
            for j in 0..N {
                lo[j] = (sum[j] * t2 - next[j] * t1) / det;
                hi[j] = lo[j] + 64.0 * (16.0 * next[j] - t1 * sum[j]) / det;
            }
        }
    }
    if indices & (1 << (bits - 1)) != 0 {
        core::mem::swap(&mut lo, &mut hi);
        indices ^= u64::MAX >> (64 - bits * 16);
    }
    let mask = (1 << (bits - 1)) - 1;
    indices = (indices & mask) | ((indices >> 1) & !mask);
    Fit {
        lo: lo.map(|x| x as u32),
        hi: hi.map(|x| x as u32),
        indices,
        error,
    }
}

fn endpoints<const N: usize>(f: &Fit<N>) -> u64 {
    let mut bits = 0;
    for j in 0..N {
        bits |= ((f.lo[j] >> 1 | (f.hi[j] >> 1) << 7) as u64) << (14 * j);
    }
    bits
}

fn encode<const MATERIAL: bool>(block: &Block) -> [u8; 16] {
    let w = if MATERIAL {
        [1.0, 1.0, 0.56, 2.25]
    } else {
        [1.0, 1.2, 0.9, 1.0]
    };
    let full = fit::<4, MATERIAL>(block, [0, 1, 2, 3], &w);
    let mut best = full.error;
    let mut low = 64 | endpoints(&full) << 7 | ((full.lo[0] & 1) as u64) << 63;
    let mut high = (full.hi[0] & 1) as u64 | full.indices << 1;
    if MATERIAL && best > 0.0 {
        for rotation in 0..4 {
            let mut order = [0, 1, 2, 3];
            if rotation != 0 {
                order.swap(rotation - 1, 3);
            }
            let [r, g, b, a] = order;
            let rgb = fit::<3, true>(block, [r, g, b], &w);
            if rgb.error >= best {
                continue;
            }
            let alpha = fit::<1, true>(block, [a], &w);
            let error = rgb.error + alpha.error;
            if error < best {
                best = error;
                low = 32
                    | (rotation as u64) << 6
                    | endpoints(&rgb) << 8
                    | (alpha.lo[0] as u64) << 50
                    | (alpha.hi[0] as u64) << 58;
                high = (alpha.hi[0] >> 6) as u64 | rgb.indices << 2 | alpha.indices << 33;
            }
        }
    }
    (low as u128 | (high as u128) << 64).to_le_bytes()
}

pub fn encode_level(src: &[u8], width: usize, height: usize, material: bool, dst: &mut [u8]) {
    let mut out = dst.chunks_exact_mut(16);
    for y in (0..height).step_by(4) {
        for x in (0..width).step_by(4) {
            let mut block = [[0.0; 4]; 16];
            for (i, pixel) in block.iter_mut().enumerate() {
                let row = (y + i / 4).min(height - 1);
                let col = (x + i % 4).min(width - 1);
                let base = (row * width + col) * 4;
                for c in 0..4 {
                    pixel[c] = src[base + c] as f64;
                }
            }
            let bytes = if material {
                encode::<true>(&block)
            } else {
                encode::<false>(&block)
            };
            out.next().unwrap().copy_from_slice(&bytes);
        }
    }
}
