// Mesh distance field from the leaf triangles for scene lighting.
// Only + - * / sqrt floor and ceil touch
// floats, so every build of the core emits the same bytes.
//
// Output 'HWF1': 16-word header (magic, version, nx, ny, nz, flags,
// voxel, origin x y z, range in voxels, 5 reserved), then nx*ny*nz
// distance bytes and as many material bytes, each run padded to a word.
// A distance byte b means (b - 128) / 127 * range voxels; sample i sits
// at origin + (i + 0.5) * voxel. Flag 1: unsigned (the mesh is open or
// its winding is unusable), biased so the surface is a shell half a
// voxel thick. The material byte is the slot of the nearest triangle,
// 255 where no triangle is within the stored range.

const MAGIC: u32 = 0x3146_5748;
pub const RANGE: f32 = 4.0;
const PAD: usize = 2;
const FAR: f32 = 1e30;

type V = [f32; 3];
fn sub(a: V, b: V) -> V {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn dot(a: V, b: V) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/// Squared distance from p to triangle abc (Ericson, Real-Time Collision
/// Detection, 5.1.5).
fn tri2(p: V, a: V, b: V, c: V) -> f32 {
    let (ab, ac, ap) = (sub(b, a), sub(c, a), sub(p, a));
    let (d1, d2) = (dot(ab, ap), dot(ac, ap));
    let at = |q: V| {
        let d = sub(p, q);
        dot(d, d)
    };
    if d1 <= 0.0 && d2 <= 0.0 {
        return at(a);
    }
    let bp = sub(p, b);
    let (d3, d4) = (dot(ab, bp), dot(ac, bp));
    if d3 >= 0.0 && d4 <= d3 {
        return at(b);
    }
    let along = |o: V, d: V, t: f32| [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];
    let vc = d1 * d4 - d3 * d2;
    if vc <= 0.0 && d1 >= 0.0 && d3 <= 0.0 {
        return at(along(a, ab, d1 / (d1 - d3)));
    }
    let cp = sub(p, c);
    let (d5, d6) = (dot(ab, cp), dot(ac, cp));
    if d6 >= 0.0 && d5 <= d6 {
        return at(c);
    }
    let vb = d5 * d2 - d1 * d6;
    if vb <= 0.0 && d2 >= 0.0 && d6 <= 0.0 {
        return at(along(a, ac, d2 / (d2 - d6)));
    }
    let va = d3 * d6 - d5 * d4;
    if va <= 0.0 && (d4 - d3) >= 0.0 && (d5 - d6) >= 0.0 {
        return at(along(b, sub(c, b), (d4 - d3) / ((d4 - d3) + (d5 - d6))));
    }
    let sum = va + vb + vc;
    if sum == 0.0 {
        return at(a);
    }
    let (v, w) = (vb / sum, vc / sum);
    at([a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w])
}

/// Integer with the order of the float.
fn order(f: f32) -> i32 {
    let b = f.to_bits() as i32;
    b ^ ((b >> 31) & 0x7fff_ffff)
}

pub struct Field {
    pub dims: [usize; 3],
    pub voxel: f32,
    pub origin: V,
    pub unsigned: bool,
    pub dist: Vec<u8>,
    pub mat: Vec<u8>,
}

/// `voxel` is the wanted sample spacing; it grows until the longest side
/// fits in `max_dim` samples, padding included.
pub fn build(pos: &[f32], idx: &[u32], mat: &[u32], voxel: f32, max_dim: usize) -> Field {
    let p = |i: u32| -> V { [pos[i as usize * 3], pos[i as usize * 3 + 1], pos[i as usize * 3 + 2]] };
    let (mut lo, mut hi) = ([f32::MAX; 3], [f32::MIN; 3]);
    for &i in idx {
        let q = p(i);
        for a in 0..3 {
            lo[a] = lo[a].min(q[a]);
            hi[a] = hi[a].max(q[a]);
        }
    }
    let extent = (hi[0] - lo[0]).max(hi[1] - lo[1]).max(hi[2] - lo[2]).max(1e-6);
    let room = (max_dim.max(2 * PAD + 2) - 2 * PAD) as f32;
    let v = if voxel > 0.0 && voxel.is_finite() { voxel } else { extent / room }.max(extent / room);
    let mut dims = [0usize; 3];
    let mut origin = [0f32; 3];
    for a in 0..3 {
        let n = ((hi[a] - lo[a]) / v).ceil().max(1.0) as usize;
        dims[a] = n + 2 * PAD;
        // Centre the samples on the bounds.
        origin[a] = (lo[a] + hi[a]) * 0.5 - dims[a] as f32 * v * 0.5;
    }
    let [nx, ny, nz] = dims;
    let n = nx * ny * nz;
    let centre = |x: usize, y: usize, z: usize| -> V { [origin[0] + (x as f32 + 0.5) * v, origin[1] + (y as f32 + 0.5) * v, origin[2] + (z as f32 + 0.5) * v] };
    let mut d2 = vec![FAR; n];
    let mut near = vec![u32::MAX; n];
    let tri = |t: u32| -> (V, V, V) { (p(idx[t as usize * 3]), p(idx[t as usize * 3 + 1]), p(idx[t as usize * 3 + 2])) };
    // Exact distances one sample around every triangle.
    let cell = |q: f32, a: usize, up: bool| -> usize {
        let f = (q - origin[a]) / v - 0.5;
        let i = if up { f.ceil() + 1.0 } else { f.floor() - 1.0 };
        i.max(0.0).min(dims[a] as f32 - 1.0) as usize
    };
    for t in 0..(idx.len() / 3) as u32 {
        let (a, b, c) = tri(t);
        let mut r = [[0usize; 2]; 3];
        for k in 0..3 {
            r[k] = [cell(a[k].min(b[k]).min(c[k]), k, false), cell(a[k].max(b[k]).max(c[k]), k, true)];
        }
        for z in r[2][0]..=r[2][1] {
            for y in r[1][0]..=r[1][1] {
                for x in r[0][0]..=r[0][1] {
                    let i = (z * ny + y) * nx + x;
                    let d = tri2(centre(x, y, z), a, b, c);
                    if d < d2[i] {
                        d2[i] = d;
                        near[i] = t;
                    }
                }
            }
        }
    }
    // Carry the nearest triangle outwards: a sample tries the triangles
    // its three upstream neighbours found. Eight sweeps, twice.
    let limit = (RANGE + 1.0) * v;
    let limit2 = limit * limit;
    for sweep in 0..16 {
        let (bx, by, bz) = (sweep & 1 != 0, sweep & 2 != 0, sweep & 4 != 0);
        for zi in 0..nz {
            let z = if bz { nz - 1 - zi } else { zi };
            for yi in 0..ny {
                let y = if by { ny - 1 - yi } else { yi };
                for xi in 0..nx {
                    let x = if bx { nx - 1 - xi } else { xi };
                    let i = (z * ny + y) * nx + x;
                    let mut from = [usize::MAX; 3];
                    if xi > 0 {
                        from[0] = if bx { i + 1 } else { i - 1 };
                    }
                    if yi > 0 {
                        from[1] = if by { i + nx } else { i - nx };
                    }
                    if zi > 0 {
                        from[2] = if bz { i + nx * ny } else { i - nx * ny };
                    }
                    for j in from {
                        if j == usize::MAX || near[j] == u32::MAX || near[j] == near[i] || d2[j] > limit2 {
                            continue;
                        }
                        let (a, b, c) = tri(near[j]);
                        let d = tri2(centre(x, y, z), a, b, c);
                        if d < d2[i] {
                            d2[i] = d;
                            near[i] = near[j];
                        }
                    }
                }
            }
        }
    }
    // Inside where the surface winds around the sample along at least two
    // of the three axes. A mesh with open borders has no inside.
    let unsigned = open_edges(pos, idx);
    let mut votes = vec![0u8; if unsigned { 0 } else { n }];
    if !unsigned {
        let mut hits: Vec<(u32, f32, i32)> = Vec::new();
        for axis in 0..3 {
            let (u, w) = ((axis + 1) % 3, (axis + 2) % 3);
            hits.clear();
            // Columns pass just off the sample centres so none runs along an edge.
            let off = [0.000_37 * v, 0.000_61 * v];
            for t in 0..(idx.len() / 3) as u32 {
                let (a, b, c) = tri(t);
                let area = (b[u] - a[u]) * (c[w] - a[w]) - (c[u] - a[u]) * (b[w] - a[w]);
                if area == 0.0 {
                    continue;
                }
                let span = |k: usize, o: f32| -> (usize, usize) {
                    let f = |q: f32| (q - origin[k] - o) / v - 0.5;
                    let lo = f(a[k].min(b[k]).min(c[k])).ceil().max(0.0);
                    let hi = f(a[k].max(b[k]).max(c[k])).floor().min(dims[k] as f32 - 1.0);
                    if hi < lo {
                        (1, 0)
                    } else {
                        (lo as usize, hi as usize)
                    }
                };
                let (u0, u1) = span(u, off[0]);
                let (w0, w1) = span(w, off[1]);
                for wi in w0..=w1 {
                    for ui in u0..=u1 {
                        let (pu, pw) = (origin[u] + (ui as f32 + 0.5) * v + off[0], origin[w] + (wi as f32 + 0.5) * v + off[1]);
                        let e0 = (b[u] - a[u]) * (pw - a[w]) - (b[w] - a[w]) * (pu - a[u]);
                        let e1 = (c[u] - b[u]) * (pw - b[w]) - (c[w] - b[w]) * (pu - b[u]);
                        let e2 = (a[u] - c[u]) * (pw - c[w]) - (a[w] - c[w]) * (pu - c[u]);
                        if !((e0 >= 0.0 && e1 >= 0.0 && e2 >= 0.0) || (e0 <= 0.0 && e1 <= 0.0 && e2 <= 0.0)) {
                            continue;
                        }
                        let depth = (a[axis] * e1 + b[axis] * e2 + c[axis] * e0) / area;
                        hits.push(((wi * dims[u] + ui) as u32, depth, if area > 0.0 { 1 } else { -1 }));
                    }
                }
            }
            hits.sort_unstable_by_key(|h| (h.0, order(h.1)));
            let mut s = 0;
            while s < hits.len() {
                let mut e = s;
                while e < hits.len() && hits[e].0 == hits[s].0 {
                    e += 1;
                }
                let (ui, wi) = (hits[s].0 as usize % dims[u], hits[s].0 as usize / dims[u]);
                let (mut k, mut wind) = (s, 0i32);
                for ai in 0..dims[axis] {
                    let q = origin[axis] + (ai as f32 + 0.5) * v;
                    while k < e && hits[k].1 < q {
                        wind += hits[k].2;
                        k += 1;
                    }
                    if wind != 0 {
                        let mut at = [0usize; 3];
                        at[axis] = ai;
                        at[u] = ui;
                        at[w] = wi;
                        votes[(at[2] * ny + at[1]) * nx + at[0]] += 1;
                    }
                }
                s = e;
            }
        }
    }
    let mut dist = vec![0u8; n];
    let mut slot = vec![255u8; n];
    for i in 0..n {
        let mut d = d2[i].min(FAR).sqrt() / v;
        if unsigned {
            d -= 0.5;
        } else if votes[i] >= 2 {
            d = -d;
        }
        let q = (d / RANGE).max(-1.0).min(1.0) * 127.0 + 128.0;
        dist[i] = (q + 0.5).floor() as u8;
        if near[i] != u32::MAX && d2[i] <= limit2 {
            slot[i] = if mat.is_empty() { 0 } else { mat[near[i] as usize].min(254) as u8 };
        }
    }
    Field { dims, voxel: v, origin, unsigned, dist, mat: slot }
}

/// True when some edge of the position-welded mesh is not shared by
/// exactly two triangles in opposite directions.
fn open_edges(pos: &[f32], idx: &[u32]) -> bool {
    let (id, _) = crate::dag::weld(pos, &[], 0);
    let mut edges: Vec<(u32, u32)> = Vec::with_capacity(idx.len());
    for t in idx.chunks_exact(3) {
        let w = [id[t[0] as usize], id[t[1] as usize], id[t[2] as usize]];
        if w[0] == w[1] || w[1] == w[2] || w[0] == w[2] {
            continue;
        }
        for k in 0..3 {
            edges.push((w[k], w[(k + 1) % 3]));
        }
    }
    let mut back: Vec<(u32, u32)> = edges.iter().map(|e| (e.1, e.0)).collect();
    edges.sort_unstable();
    back.sort_unstable();
    edges != back
}

pub fn pack(f: &Field) -> Vec<u32> {
    let mut out = vec![
        MAGIC, 1, f.dims[0] as u32, f.dims[1] as u32, f.dims[2] as u32, f.unsigned as u32, f.voxel.to_bits(), f.origin[0].to_bits(),
        f.origin[1].to_bits(), f.origin[2].to_bits(), RANGE.to_bits(), 0, 0, 0, 0, 0,
    ];
    for bytes in [&f.dist, &f.mat] {
        for chunk in bytes.chunks(4) {
            let mut b = [0u8; 4];
            b[..chunk.len()].copy_from_slice(chunk);
            out.push(u32::from_le_bytes(b));
        }
    }
    out
}
