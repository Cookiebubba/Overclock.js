// Page codec. A page is the vertex and triangle words of a run of
// clusters; the hierarchy (cluster records) streams separately and is
// always resident. The filter turns the words into byte planes of small
// numbers that deflate well; the decoder returns the exact GPU words.
//
// Plain : n, then n words (vertices | triangles << 16), then 3 words per
//         vertex, then 1 word per triangle (three 10-bit corners).
// Packed: 'HWP2', n, vertices, triangles, positions, normals, uvs, 0,
//         then byte planes, each padded to a word (sizes in `layout`).
//
// A vertex is a (position, normal, uv) triple and hard edges and chart
// seams repeat two of the three, so each part is coded on its own: 0 for
// a value new to the cluster, else how far back it sits in the cluster's
// list of distinct values. New values are zigzag deltas to the previous
// new one. A corner is (next - index) mod 1024 where next counts the
// vertices introduced so far: 0 for a new vertex in first-use order.

const MAGIC: u32 = 0x3250_5748;
const PLANES: usize = 21;

fn zig(d: u16) -> u16 {
    (d << 1) ^ (0u16.wrapping_sub(d >> 15))
}
fn zag(z: u16) -> u16 {
    (z >> 1) ^ 0u16.wrapping_sub(z & 1)
}

// counts, three reference planes and their high bits, x y z lo/hi,
// two normal bytes, u v lo/hi, three corner planes and their high bits.
fn layout(n: usize, nv: usize, nt: usize, np: usize, nn: usize, nu: usize) -> [usize; PLANES] {
    [n * 4, nv, nv, nv, nv, np, np, np, np, np, np, nn, nn, nu, nu, nu, nu, nt, nt, nt, nt]
}

fn counts(plain: &[u32]) -> Option<(usize, usize, usize)> {
    let n = *plain.first()? as usize;
    if n > plain.len() - 1 {
        return None;
    }
    let (mut nv, mut nt) = (0usize, 0usize);
    for &c in &plain[1..1 + n] {
        let (v, t) = ((c & 0xffff) as usize, (c >> 16) as usize);
        if v > 1024 {
            return None;
        }
        nv += v;
        nt += t;
    }
    if plain.len() != 1 + n + nv * 3 + nt {
        return None;
    }
    Some((n, nv, nt))
}

/// Parts of a vertex as 64-bit keys: position, normal, uv.
fn parts(a: u32, b: u32, s: u32) -> [u64; 3] {
    [a as u64 | ((b & 0xffff) as u64) << 32, (b >> 16) as u64, s as u64]
}

pub fn encode(plain: &[u32]) -> Vec<u32> {
    let Some((n, nv, nt)) = counts(plain) else { return Vec::new() };
    let mut planes: Vec<Vec<u8>> = vec![Vec::new(); PLANES];
    let (verts, tris) = plain[1 + n..].split_at(nv * 3);
    let (mut v, mut t) = (0usize, 0usize);
    let mut seen: [Vec<u64>; 3] = [Vec::new(), Vec::new(), Vec::new()];
    let mut table = vec![(u64::MAX, 0u16); 4096];
    let mut total = [0usize; 3];
    for &c in &plain[1..1 + n] {
        planes[0].extend_from_slice(&c.to_le_bytes());
        let (cv, ct) = ((c & 0xffff) as usize, (c >> 16) as usize);
        for s in seen.iter_mut() {
            s.clear();
        }
        for e in table.iter_mut() {
            e.0 = u64::MAX;
        }
        let mut prev = [0u64; 3];
        for i in v..v + cv {
            let key = parts(verts[i * 3], verts[i * 3 + 1], verts[i * 3 + 2]);
            let mut hi = 0u32;
            for g in 0..3 {
                // One table for the three parts; the part rides in the key.
                let tagged = key[g] | (g as u64) << 60;
                let mut h = (tagged.wrapping_mul(0x9E37_79B9_7F4A_7C15) >> 52) as usize;
                while table[h].0 != u64::MAX && table[h].0 != tagged {
                    h = (h + 1) & 4095;
                }
                let code = if table[h].0 == tagged {
                    (seen[g].len() - table[h].1 as usize) as u32
                } else {
                    table[h] = (tagged, seen[g].len() as u16);
                    seen[g].push(key[g]);
                    let (old, new) = (prev[g], key[g]);
                    prev[g] = new;
                    let wide = |planes: &mut Vec<Vec<u8>>, p: usize, shift: u32| {
                        let z = zig(((new >> shift) as u16).wrapping_sub((old >> shift) as u16));
                        planes[p].push(z as u8);
                        planes[p + 1].push((z >> 8) as u8);
                    };
                    match g {
                        0 => {
                            wide(&mut planes, 5, 0);
                            wide(&mut planes, 7, 16);
                            wide(&mut planes, 9, 32);
                        }
                        1 => {
                            planes[11].push((new as u8).wrapping_sub(old as u8));
                            planes[12].push(((new >> 8) as u8).wrapping_sub((old >> 8) as u8));
                        }
                        _ => {
                            wide(&mut planes, 13, 0);
                            wide(&mut planes, 15, 16);
                        }
                    }
                    0
                };
                planes[1 + g].push(code as u8);
                hi |= (code >> 8) << (2 * g);
            }
            planes[4].push(hi as u8);
        }
        for g in 0..3 {
            total[g] += seen[g].len();
        }
        let mut next = 0u32;
        for &w in &tris[t..t + ct] {
            let mut hi = (w >> 30) << 6;
            for k in 0..3 {
                let idx = (w >> (10 * k)) & 1023;
                let code = next.wrapping_sub(idx) & 1023;
                next += (code == 0) as u32;
                planes[17 + k].push(code as u8);
                hi |= (code >> 8) << (2 * k);
            }
            planes[20].push(hi as u8);
        }
        v += cv;
        t += ct;
    }
    let mut out = vec![MAGIC, n as u32, nv as u32, nt as u32, total[0] as u32, total[1] as u32, total[2] as u32, 0];
    for p in &planes {
        for chunk in p.chunks(4) {
            let mut b = [0u8; 4];
            b[..chunk.len()].copy_from_slice(chunk);
            out.push(u32::from_le_bytes(b));
        }
    }
    out
}

pub fn decode(packed: &[u32]) -> Vec<u32> {
    if packed.len() < 8 || packed[0] != MAGIC {
        return Vec::new();
    }
    let [n, nv, nt, np, nn, nu] = [1, 2, 3, 4, 5, 6].map(|i| packed[i] as usize);
    if n > 1 << 24 || nv > 1 << 28 || nt > 1 << 28 || np > nv || nn > nv || nu > nv {
        return Vec::new();
    }
    let sizes = layout(n, nv, nt, np, nn, nu);
    let mut starts = [0usize; PLANES];
    let mut at = 8usize;
    for k in 0..PLANES {
        starts[k] = at;
        at += sizes[k].div_ceil(4);
    }
    if at != packed.len() {
        return Vec::new();
    }
    let byte = |plane: usize, i: usize| (packed[starts[plane] + i / 4] >> (8 * (i % 4))) as u8;
    let mut out = Vec::with_capacity(1 + n + nv * 3 + nt);
    out.push(n as u32);
    let (mut sv, mut st) = (0usize, 0usize);
    for c in 0..n {
        let w = packed[8 + c];
        out.push(w);
        sv += (w & 0xffff) as usize;
        st += (w >> 16) as usize;
    }
    if sv != nv || st != nt {
        return Vec::new();
    }
    let mut seen: [Vec<u64>; 3] = [Vec::new(), Vec::new(), Vec::new()];
    let mut used = [0usize; 3];
    let limit = [np, nn, nu];
    let mut v = 0usize;
    for c in 0..n {
        let cv = (packed[8 + c] & 0xffff) as usize;
        for s in seen.iter_mut() {
            s.clear();
        }
        let mut prev = [0u64; 3];
        for i in v..v + cv {
            let hi = byte(4, i) as usize;
            let mut key = [0u64; 3];
            for g in 0..3 {
                let code = byte(1 + g, i) as usize | ((hi >> (2 * g)) & 3) << 8;
                if code != 0 {
                    if code > seen[g].len() {
                        return Vec::new();
                    }
                    key[g] = seen[g][seen[g].len() - code];
                    continue;
                }
                let j = used[g];
                if j >= limit[g] {
                    return Vec::new();
                }
                used[g] += 1;
                let old = prev[g];
                let wide = |p: usize, shift: u32| ((old >> shift) as u16).wrapping_add(zag(byte(p, j) as u16 | (byte(p + 1, j) as u16) << 8)) as u64;
                let new = match g {
                    0 => wide(5, 0) | wide(7, 16) << 16 | wide(9, 32) << 32,
                    1 => (old as u8).wrapping_add(byte(11, j)) as u64 | (((old >> 8) as u8).wrapping_add(byte(12, j)) as u64) << 8,
                    _ => wide(13, 0) | wide(15, 16) << 16,
                };
                prev[g] = new;
                seen[g].push(new);
                key[g] = new;
            }
            out.push(key[0] as u32);
            out.push((key[0] >> 32) as u32 | (key[1] as u32) << 16);
            out.push(key[2] as u32);
        }
        v += cv;
    }
    let mut t = 0usize;
    for c in 0..n {
        let ct = (packed[8 + c] >> 16) as usize;
        let mut next = 0u32;
        for i in t..t + ct {
            let hi = byte(20, i) as u32;
            let mut w = (hi >> 6) << 30;
            for k in 0..3 {
                let code = byte(17 + k, i) as u32 | ((hi >> (2 * k)) & 3) << 8;
                w |= (next.wrapping_sub(code) & 1023) << (10 * k);
                next += (code == 0) as u32;
            }
            out.push(w);
        }
        t += ct;
    }
    out
}
