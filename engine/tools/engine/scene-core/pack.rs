// Quantized cluster pages. Everything is little-endian u32 words so the
// same blob is a GPU storage buffer, a streamed page and a parity fixture.
//
// Input : 'HWM1', vertices, triangles, flags (1 normals, 2 uvs, 4 materials),
//         step (f32), 3 reserved, then positions, [normals], [uvs], indices,
//         [material per triangle]. Flags 8 and 16 force sliding or kept UV charts.
// Output: 16-word header, clusters (32 words), vertices (3 words),
//         triangles (1 word: three 10-bit corners), pages (8 words), page dependencies, group errors.
use crate::dag::{bounds, build, p3, weld, Cluster, Dag, MAX_TRIS, NONE};

pub const WORDS: usize = 32;
pub const PAGE_BYTES: usize = 128 * 1024;
const IN_MAGIC: u32 = 0x314D_5748;
const OUT_MAGIC: u32 = 0x3144_5748;

fn floats(words: &[u32]) -> &[f32] {
    // SAFETY: u32 and f32 share size and alignment; every bit pattern is valid.
    unsafe { std::slice::from_raw_parts(words.as_ptr() as *const f32, words.len()) }
}

fn grid(p: f32, step: f64) -> f64 {
    (p as f64 / step + 0.5).floor()
}

fn oct(n: [f32; 3]) -> u32 {
    let s = n[0].abs() + n[1].abs() + n[2].abs();
    if !(s > 0.0) {
        return 128 | 128 << 8;
    }
    let (mut x, mut y) = (n[0] / s, n[1] / s);
    if n[2] < 0.0 {
        let (ax, ay) = (x.abs(), y.abs());
        x = if x >= 0.0 { 1.0 - ay } else { ay - 1.0 };
        y = if y >= 0.0 { 1.0 - ax } else { ax - 1.0 };
    }
    let q = |v: f32| ((v * 0.5 + 0.5) * 255.0 + 0.5).floor().clamp(0.0, 255.0) as u32;
    q(x) | q(y) << 8
}

// Axis and meshoptimizer-style cutoff: a cluster is back-facing when
// dot(center - eye, axis) >= cutoff * |center - eye| + radius.
fn cone(pos: &[f32], tris: &[[u32; 3]]) -> ([f32; 3], f32) {
    let mut normals: Vec<[f64; 3]> = Vec::with_capacity(tris.len());
    let mut sum = [0f64; 3];
    for t in tris {
        let (a, b, c) = (p3(pos, t[0]), p3(pos, t[1]), p3(pos, t[2]));
        let u = [(b[0] - a[0]) as f64, (b[1] - a[1]) as f64, (b[2] - a[2]) as f64];
        let v = [(c[0] - a[0]) as f64, (c[1] - a[1]) as f64, (c[2] - a[2]) as f64];
        let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        let len = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
        for a in 0..3 {
            sum[a] += n[a];
        }
        if len > 0.0 {
            normals.push([n[0] / len, n[1] / len, n[2] / len]);
        }
    }
    let len = (sum[0] * sum[0] + sum[1] * sum[1] + sum[2] * sum[2]).sqrt();
    if !(len > 0.0) {
        return ([0.0, 0.0, 1.0], 2.0);
    }
    let axis = [sum[0] / len, sum[1] / len, sum[2] / len];
    let mut low = 1f64;
    for n in &normals {
        low = low.min(n[0] * axis[0] + n[1] * axis[1] + n[2] * axis[2]);
    }
    let cutoff = if low > 0.1 { (1.0 - low * low).max(0.0).sqrt() as f32 + 1e-4 } else { 2.0 };
    ([axis[0] as f32, axis[1] as f32, axis[2] as f32], cutoff)
}

struct Mesh<'a> {
    pos: &'a [f32],
    nrm: &'a [f32],
    uv: &'a [f32],
    idx: &'a [u32],
    mat: &'a [u32],
    flags: u32,
    step: f32,
}

fn parse(input: &[u32]) -> Option<Mesh<'_>> {
    if input.len() < 8 || input[0] != IN_MAGIC {
        return None;
    }
    let (nv, nt, flags) = (input[1] as usize, input[2] as usize, input[3]);
    let want = 8usize
        .saturating_add(nv.saturating_mul(3))
        .saturating_add(if flags & 1 != 0 { nv.saturating_mul(3) } else { 0 })
        .saturating_add(if flags & 2 != 0 { nv.saturating_mul(2) } else { 0 })
        .saturating_add(nt.saturating_mul(3))
        .saturating_add(if flags & 4 != 0 { nt } else { 0 });
    if input.len() != want || nv == 0 || nt == 0 || nv > 1 << 28 || nt > 1 << 28 {
        return None;
    }
    let mut at = 8;
    let mut take = |n: usize| {
        at += n;
        &input[at - n..at]
    };
    let pos = floats(take(nv * 3));
    let nrm = floats(take(if flags & 1 != 0 { nv * 3 } else { 0 }));
    let uv = floats(take(if flags & 2 != 0 { nv * 2 } else { 0 }));
    let idx = take(nt * 3);
    let mat = take(if flags & 4 != 0 { nt } else { 0 });
    if idx.iter().any(|&i| i as usize >= nv) || pos.iter().any(|p| !p.is_finite()) || mat.iter().any(|&m| m > 0xffff) {
        return None;
    }
    if nrm.iter().chain(uv).any(|p| !p.is_finite()) {
        return None;
    }
    Some(Mesh { pos, nrm, uv, idx, mat, flags, step: f32::from_bits(input[4]) })
}

pub fn cook(input: &[u32]) -> Vec<u32> {
    let Some(m) = parse(input) else { return Vec::new() };
    let dag = build(m.pos, m.nrm, m.uv, m.idx, m.mat, if m.flags & 8 != 0 { 1 } else if m.flags & 16 != 0 { 2 } else { 0 }, m.flags >> 5 & 15);
    pack(&dag, m.pos, m.nrm, m.uv, m.step, m.flags & 3 | if dag.hard { 4 } else { 0 })
}

/// Pages for a cluster DAG built elsewhere (src/scene/dag-meshopt.js) over
/// the same mesh blob: 'HWX1', clusters, groups, levels, the group errors,
/// then for each cluster sixteen words (material, level, group, parent
/// group, sphere, parent sphere, error, parent error, triangles, 0) and
/// its triangles as source vertex indices. Children come before parents
/// and a group's clusters are adjacent. A negative sphere radius asks for
/// the bounds of the triangles.
pub fn cook_external(input: &[u32], ext: &[u32]) -> Vec<u32> {
    let Some(m) = parse(input) else { return Vec::new() };
    if ext.len() < 4 || ext[0] != 0x3158_5748 {
        return Vec::new();
    }
    let (n, groups, levels) = (ext[1] as usize, ext[2] as usize, ext[3]);
    let f = floats(ext);
    let nv = (m.pos.len() / 3) as u32;
    let mut at = 4usize;
    if n == 0 || ext.len() < at + groups {
        return Vec::new();
    }
    let group_err = f[at..at + groups].to_vec();
    at += groups;
    let known = |g: u32| g == NONE || (g as usize) < groups;
    let mut clusters = Vec::with_capacity(n.min(1 << 24));
    for _ in 0..n {
        if ext.len() < at + 16 {
            return Vec::new();
        }
        let (h, hf) = (&ext[at..at + 16], &f[at..at + 16]);
        let nt = h[14] as usize;
        at += 16;
        if nt == 0 || nt > MAX_TRIS || ext.len() < at + nt * 3 || h[0] > 0xffff || h[1] > 0xffff || !known(h[2]) || !known(h[3]) {
            return Vec::new();
        }
        let tris: Vec<[u32; 3]> = ext[at..at + nt * 3].chunks_exact(3).map(|t| [t[0], t[1], t[2]]).collect();
        at += nt * 3;
        if tris.iter().any(|t| t.iter().any(|&w| w >= nv)) {
            return Vec::new();
        }
        let attr = tris.iter().map(|t| [[t[0]; 2], [t[1]; 2], [t[2]; 2]]).collect();
        let sphere = if hf[7] < 0.0 { bounds(m.pos, &tris) } else { [hf[4], hf[5], hf[6], hf[7]] };
        clusters.push(Cluster { tris, attr, mat: h[0], level: h[1], sphere, err: hf[12], group: h[2], psphere: [hf[8], hf[9], hf[10], hf[11]], perr: hf[13], pgroup: h[3] });
    }
    if at != ext.len() {
        return Vec::new();
    }
    pack(&Dag { clusters, group_err, levels, dropped: 0, hard: false }, m.pos, m.nrm, m.uv, m.step, m.flags & 3)
}

/// Distance field of the same mesh blob; see field.rs.
pub fn field(input: &[u32], voxel: f32, max_dim: u32) -> Vec<u32> {
    let Some(m) = parse(input) else { return Vec::new() };
    if !(4..=1024).contains(&max_dim) {
        return Vec::new();
    }
    crate::field::pack(&crate::field::build(m.pos, m.idx, m.mat, voxel, max_dim as usize))
}

fn pack(dag: &Dag, pos: &[f32], nrm: &[f32], uv: &[f32], step: f32, flags: u32) -> Vec<u32> {
    let n = dag.clusters.len();
    let (pid, npos) = weld(pos, &[], 0);
    let mut first = vec![0u32; npos];
    for (i, &p) in pid.iter().enumerate().rev() {
        first[p as usize] = i as u32;
    }
    let (mut lo, mut hi) = ([f32::MAX; 3], [f32::MIN; 3]);
    for p in pos.chunks_exact(3) {
        for a in 0..3 {
            lo[a] = lo[a].min(p[a]);
            hi[a] = hi[a].max(p[a]);
        }
    }
    let reach = (0..3).fold(0f32, |m, a| m.max(lo[a].abs()).max(hi[a].abs()));
    // Default to about a millimetre; never let grid coordinates leave i32.
    let mut step = if step > 0.0 && step.is_finite() { step as f64 } else { 1.0 / 1024.0 };
    while reach as f64 / step > 1e9 {
        step *= 2.0;
    }
    // One grid for the whole mesh: a shared corner lands on the same
    // lattice point in every cluster and level, so borders stay closed.
    let mut mins = vec![[0f64; 3]; n];
    loop {
        let mut fits = true;
        for (i, c) in dag.clusters.iter().enumerate() {
            let (mut a, mut b) = ([f64::MAX; 3], [f64::MIN; 3]);
            for t in &c.tris {
                for &w in t {
                    let p = p3(pos, w);
                    for k in 0..3 {
                        let g = grid(p[k], step);
                        a[k] = a[k].min(g);
                        b[k] = b[k].max(g);
                    }
                }
            }
            mins[i] = a;
            fits &= (0..3).all(|k| b[k] - a[k] <= 65535.0);
        }
        if fits {
            break;
        }
        step *= 2.0;
    }
    let (mut uv_lo, mut uv_hi) = ([0f32; 2], [1f32; 2]);
    if !uv.is_empty() {
        uv_lo = [f32::MAX; 2];
        uv_hi = [f32::MIN; 2];
        for t in uv.chunks_exact(2) {
            for a in 0..2 {
                if t[a].is_finite() {
                    uv_lo[a] = uv_lo[a].min(t[a]);
                    uv_hi[a] = uv_hi[a].max(t[a]);
                }
            }
        }
    }
    let uv_scale = [(uv_hi[0] - uv_lo[0]).max(1e-20) / 65535.0, (uv_hi[1] - uv_lo[1]).max(1e-20) / 65535.0];
    let mut records: Vec<u32> = Vec::with_capacity(n * WORDS);
    let mut verts: Vec<u32> = Vec::new();
    let mut tris: Vec<u32> = Vec::new();
    let mut pages: Vec<u32> = Vec::new();
    let mut deps: Vec<u32> = Vec::new();
    let mut keys: Vec<[u32; 3]> = Vec::new();
    let mut used: Vec<[u32; 3]> = Vec::new();
    let mut order: Vec<u32> = Vec::new();
    let mut group_page = vec![NONE; dag.group_err.len()];
    let mut page_deps: Vec<u32> = Vec::new();
    let (mut page_cluster, mut page_vert, mut page_tri) = (0usize, 0usize, 0usize);
    // Coarsest first: every prefix of the list holds its own ancestors.
    for i in 0..n {
        let src = n - 1 - i;
        let c = &dag.clusters[src];
        let bytes = (i - page_cluster) * WORDS * 4 + (verts.len() / 3 - page_vert) * 12 + (tris.len() - page_tri) * 4;
        let same = i > 0 && c.group != NONE && dag.clusters[src + 1].group == c.group;
        if bytes >= PAGE_BYTES && !same {
            close(&mut pages, &mut deps, &mut page_deps, page_cluster, i, page_vert, verts.len() / 3, page_tri, tris.len());
            (page_cluster, page_vert, page_tri) = (i, verts.len() / 3, tris.len());
        }
        let page = (pages.len() / 8) as u32;
        if c.group != NONE {
            group_page[c.group as usize] = page;
        }
        if c.pgroup != NONE && group_page[c.pgroup as usize] != NONE && group_page[c.pgroup as usize] != page {
            page_deps.push(group_page[c.pgroup as usize]);
        }
        let (first_vert, first_tri) = (verts.len() / 3, tris.len());
        let m = mins[src];
        // A vertex is a distinct (position, uv source, normal source) corner.
        keys.clear();
        for (t, a) in c.tris.iter().zip(&c.attr) {
            for k in 0..3 {
                keys.push([pid[t[k] as usize], a[k][0], a[k][1]]);
            }
        }
        keys.sort_unstable();
        keys.dedup();
        // Vertices in order of first use: the page codec then spends
        // almost nothing on a corner that introduces the next one.
        order.clear();
        order.resize(keys.len(), NONE);
        used.clear();
        for (t, a) in c.tris.iter().zip(&c.attr) {
            let mut word = 0u32;
            for k in 0..3 {
                let s = keys.binary_search(&[pid[t[k] as usize], a[k][0], a[k][1]]).unwrap();
                if order[s] == NONE {
                    order[s] = used.len() as u32;
                    used.push(keys[s]);
                }
                word |= order[s] << (10 * k);
            }
            tris.push(word);
        }
        for key in &used {
            let p = p3(pos, first[key[0] as usize]);
            let q = |a: usize| (grid(p[a], step) - m[a]) as u32;
            let normal = if nrm.is_empty() { 128 | 128 << 8 } else { oct(p3(nrm, key[2])) };
            let st = if uv.is_empty() {
                0
            } else {
                let q = |a: usize| (((uv[key[1] as usize * 2 + a] - uv_lo[a]) / uv_scale[a] + 0.5).floor().clamp(0.0, 65535.0)) as u32;
                q(0) | q(1) << 16
            };
            verts.extend_from_slice(&[q(0) | q(1) << 16, q(2) | normal << 16, st]);
        }
        let cull = bounds(pos, &c.tris);
        let (axis, cutoff) = cone(pos, &c.tris);
        let f = |v: f32| v.to_bits();
        records.extend_from_slice(&[
            f(cull[0]), f(cull[1]), f(cull[2]), f(cull[3]),
            f(c.sphere[0]), f(c.sphere[1]), f(c.sphere[2]), f(c.sphere[3]),
            f(c.psphere[0]), f(c.psphere[1]), f(c.psphere[2]), f(c.psphere[3]),
            f(c.err), f(c.perr), f(cutoff), c.mat | c.level << 16,
            f(axis[0]), f(axis[1]), f(axis[2]), c.group,
            first_tri as u32, c.tris.len() as u32, first_vert as u32, (verts.len() / 3 - first_vert) as u32,
            m[0] as i32 as u32, m[1] as i32 as u32, m[2] as i32 as u32, c.pgroup,
            page, 0, 0, 0,
        ]);
    }
    close(&mut pages, &mut deps, &mut page_deps, page_cluster, n, page_vert, verts.len() / 3, page_tri, tris.len());
    let f = |v: f32| v.to_bits();
    let mut out = vec![
        OUT_MAGIC, 1, n as u32, (verts.len() / 3) as u32, tris.len() as u32, (pages.len() / 8) as u32, deps.len() as u32,
        dag.group_err.len() as u32, f(step as f32), f(uv_lo[0]), f(uv_lo[1]), f(uv_scale[0]), f(uv_scale[1]), dag.levels,
        dag.dropped, flags,
    ];
    out.reserve(records.len() + verts.len() + tris.len() + pages.len() + deps.len() + dag.group_err.len());
    out.extend_from_slice(&records);
    out.extend_from_slice(&verts);
    out.extend_from_slice(&tris);
    out.extend_from_slice(&pages);
    out.extend_from_slice(&deps);
    out.extend(dag.group_err.iter().map(|e| e.to_bits()));
    out
}

#[allow(clippy::too_many_arguments)]
fn close(pages: &mut Vec<u32>, deps: &mut Vec<u32>, own: &mut Vec<u32>, c0: usize, c1: usize, v0: usize, v1: usize, t0: usize, t1: usize) {
    own.sort_unstable();
    own.dedup();
    pages.extend_from_slice(&[c0 as u32, (c1 - c0) as u32, v0 as u32, (v1 - v0) as u32, t0 as u32, (t1 - t0) as u32, deps.len() as u32, own.len() as u32]);
    deps.append(own);
}
