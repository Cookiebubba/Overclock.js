// Cluster DAG cook: weld, cluster, group, simplify with locked group
// borders, re-split, level by level. Only + - * / and sqrt are used on
// floats, so wasm32 and native builds emit identical bytes.
use std::cmp::Reverse;
use std::collections::BinaryHeap;

pub const MAX_TRIS: usize = 128;
pub const GROUP: usize = 8;
pub const NONE: u32 = u32::MAX;
// A collapse the plain rules refuse waits until its squared error times
// this is the cheapest left.
pub const LOOSE: f64 = 4.0;
// One that crosses a chart seam or a crease, which the error does not
// price, waits for this.
pub const CROSS: f64 = 64.0;

// Built with `--cfg trace`, the native helper counts why collapses were
// refused and prints a line per level.
#[cfg(trace)]
pub static WHY: [std::sync::atomic::AtomicU32; 8] = [const { std::sync::atomic::AtomicU32::new(0) }; 8];
macro_rules! why {
    ($i:expr) => {
        #[cfg(trace)]
        WHY[$i].fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    };
}

/// Per corner: the vertex that supplies its UV and the one that supplies
/// its normal. They follow the corner through collapses, so no vertex is
/// ever invented and attribute seams need not coincide with positions.
pub type Attr = [[u32; 2]; 3];
type Part = (Vec<[u32; 3]>, Vec<Attr>, u32);

pub struct Cluster {
    pub tris: Vec<[u32; 3]>,
    pub attr: Vec<Attr>,
    pub mat: u32,
    pub level: u32,
    pub sphere: [f32; 4],
    pub err: f32,
    pub group: u32,
    pub psphere: [f32; 4],
    pub perr: f32,
    pub pgroup: u32,
}

pub struct Dag {
    pub clusters: Vec<Cluster>,
    pub group_err: Vec<f32>,
    pub levels: u32,
    pub dropped: u32,
    pub hard: bool,
}

#[derive(Clone, Copy)]
pub struct T {
    w: [u32; 3],
    a: Attr,
    c: [f32; 3],
    m: u32,
}

pub fn p3(pos: &[f32], i: u32) -> [f32; 3] {
    let i = i as usize * 3;
    [pos[i], pos[i + 1], pos[i + 2]]
}

/// Ids of vertices that agree bit for bit on position and, optionally,
/// on `width` floats of one more stream. Returns the ids and their count.
pub fn weld(pos: &[f32], extra: &[f32], width: usize) -> (Vec<u32>, usize) {
    let n = pos.len() / 3;
    let cap = (n * 2).next_power_of_two().max(16);
    let mut table = vec![NONE; cap];
    let mut first: Vec<u32> = Vec::new();
    let mut id = vec![0u32; n];
    let key = |i: usize| {
        let mut k = [0u32; 6];
        for a in 0..3 {
            k[a] = (pos[i * 3 + a] + 0.0).to_bits();
        }
        if !extra.is_empty() {
            for a in 0..width {
                k[3 + a] = (extra[i * width + a] + 0.0).to_bits();
            }
        }
        k
    };
    for i in 0..n {
        let k = key(i);
        let mut h = k[0].wrapping_mul(0x9E3779B1) ^ k[1].wrapping_mul(0x85EBCA77) ^ k[2].wrapping_mul(0xC2B2AE3D)
            ^ k[3].wrapping_mul(0x27D4EB2F) ^ k[4].wrapping_mul(0x165667B1) ^ k[5].wrapping_mul(0x9E3779B9);
        h ^= h >> 15;
        let mut h = h as usize & (cap - 1);
        loop {
            let t = table[h];
            if t == NONE {
                table[h] = first.len() as u32;
                id[i] = first.len() as u32;
                first.push(i as u32);
                break;
            }
            if key(first[t as usize] as usize) == k {
                id[i] = t;
                break;
            }
            h = (h + 1) & (cap - 1);
        }
    }
    (id, first.len())
}

fn nth(ts: &mut [T], k: usize, ax: usize) {
    let (mut lo, mut hi) = (0usize, ts.len());
    while hi - lo > 1 {
        let (a, b, c) = (ts[lo].c[ax], ts[lo + (hi - lo) / 2].c[ax], ts[hi - 1].c[ax]);
        let p = if (a <= b) == (b <= c) { b } else if (b <= a) == (a <= c) { a } else { c };
        let (mut i, mut lt, mut gt) = (lo, lo, hi);
        while i < gt {
            let v = ts[i].c[ax];
            if v < p {
                ts.swap(i, lt);
                lt += 1;
                i += 1;
            } else if v > p {
                gt -= 1;
                ts.swap(i, gt);
            } else {
                i += 1;
            }
        }
        if k < lt {
            hi = lt;
        } else if k >= gt {
            lo = gt;
        } else {
            return;
        }
    }
}

fn bisect(ts: &mut [T], out: &mut Vec<Part>) {
    let n = ts.len();
    if n <= MAX_TRIS {
        out.push((ts.iter().map(|t| t.w).collect(), ts.iter().map(|t| t.a).collect(), ts[0].m));
        return;
    }
    let (mut lo, mut hi) = ([f32::MAX; 3], [f32::MIN; 3]);
    for t in ts.iter() {
        for a in 0..3 {
            lo[a] = lo[a].min(t.c[a]);
            hi[a] = hi[a].max(t.c[a]);
        }
    }
    let e = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
    let ax = if e[0] >= e[1] && e[0] >= e[2] { 0 } else if e[1] >= e[2] { 1 } else { 2 };
    let k = n.div_ceil(MAX_TRIS).max(2);
    let left = ((k / 2) * n / k).clamp(1, n - 1);
    nth(ts, left, ax);
    let (a, b) = ts.split_at_mut(left);
    bisect(a, out);
    bisect(b, out);
}

// One material per cluster, so a forward pass can still draw by slot.
fn split(ts: &mut [T], out: &mut Vec<Part>) {
    ts.sort_unstable_by(|a, b| (a.m, a.w, a.a).cmp(&(b.m, b.w, b.a)));
    let mut s = 0;
    while s < ts.len() {
        let mut e = s;
        while e < ts.len() && ts[e].m == ts[s].m {
            e += 1;
        }
        bisect(&mut ts[s..e], out);
        s = e;
    }
}

fn centroid(pos: &[f32], w: [u32; 3]) -> [f32; 3] {
    let (a, b, c) = (p3(pos, w[0]), p3(pos, w[1]), p3(pos, w[2]));
    [(a[0] + b[0] + c[0]) / 3.0, (a[1] + b[1] + c[1]) / 3.0, (a[2] + b[2] + c[2]) / 3.0]
}

pub fn bounds(pos: &[f32], tris: &[[u32; 3]]) -> [f32; 4] {
    let (mut lo, mut hi) = ([f32::MAX; 3], [f32::MIN; 3]);
    for t in tris {
        for &w in t {
            let p = p3(pos, w);
            for a in 0..3 {
                lo[a] = lo[a].min(p[a]);
                hi[a] = hi[a].max(p[a]);
            }
        }
    }
    let c = [(lo[0] + hi[0]) * 0.5, (lo[1] + hi[1]) * 0.5, (lo[2] + hi[2]) * 0.5];
    let mut r2 = 0f32;
    for t in tris {
        for &w in t {
            let p = p3(pos, w);
            let d = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
            r2 = r2.max(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
        }
    }
    // Round the radius up so the sphere encloses after the f32 sqrt.
    [c[0], c[1], c[2], r2.sqrt() * 1.00001 + 1e-9]
}

fn enclose(spheres: &[[f32; 4]]) -> [f32; 4] {
    let (mut lo, mut hi) = ([f32::MAX; 3], [f32::MIN; 3]);
    for s in spheres {
        for a in 0..3 {
            lo[a] = lo[a].min(s[a] - s[3]);
            hi[a] = hi[a].max(s[a] + s[3]);
        }
    }
    let c = [(lo[0] + hi[0]) * 0.5, (lo[1] + hi[1]) * 0.5, (lo[2] + hi[2]) * 0.5];
    let mut r = 0f32;
    for s in spheres {
        let d = [s[0] - c[0], s[1] - c[1], s[2] - c[2]];
        r = r.max((d[0] * d[0] + d[1] * d[1] + d[2] * d[2]).sqrt() + s[3]);
    }
    [c[0], c[1], c[2], r * 1.0001 + 1e-9]
}

type Quadric = [f64; 11];

fn plane(q: &mut Quadric, n: [f64; 3], d: f64, w: f64) {
    q[0] += w * n[0] * n[0];
    q[1] += w * n[1] * n[1];
    q[2] += w * n[2] * n[2];
    q[3] += w * n[0] * n[1];
    q[4] += w * n[0] * n[2];
    q[5] += w * n[1] * n[2];
    q[6] += w * n[0] * d;
    q[7] += w * n[1] * d;
    q[8] += w * n[2] * d;
    q[9] += w * d * d;
    q[10] += w;
}

fn sub(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn cross(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

#[derive(Clone, Copy)]
struct Edge {
    n: u32,
    count: u32,
    seam: bool,
    pin: bool,
    wu: u32,
    wn: u32,
    m: u32,
}

#[derive(Default)]
pub struct Simp {
    p: Vec<[f64; 3]>,
    lock: Vec<bool>,
    t: Vec<[u32; 3]>,
    w: Vec<[u32; 3]>,
    a: Vec<Attr>,
    // Welded (position, uv) and (position, normal) ids of each corner.
    ct: Vec<[u32; 3]>,
    cn: Vec<[u32; 3]>,
    rep: Vec<u32>,
    hard: bool,
    m: Vec<u32>,
    alive: Vec<bool>,
    vt: Vec<Vec<u32>>,
    q: Vec<Quadric>,
    stamp: Vec<u32>,
    ring: Vec<Edge>,
    other: Vec<u32>,
    map: Vec<(u32, u32, u32)>,
    nmap: Vec<(u32, u32, u32)>,
    lmap: Vec<u32>,
    heap: BinaryHeap<Reverse<(u64, u32, u32, u32, u32, u32)>>,
    // Collapses that change the topology or cross a seam are allowed, at
    // LOOSE times their cost (`loose` while one is being checked).
    pub permissive: bool,
    pub seams: bool,
    cross: bool,
    loose: bool,
    comp: Vec<u32>,
    isles: Vec<(u64, u32)>,
}

impl Simp {
    fn ring_of(&self, u: u32, ring: &mut Vec<Edge>) {
        ring.clear();
        for &ti in &self.vt[u as usize] {
            let (t, w) = (self.t[ti as usize], self.ct[ti as usize]);
            let c = if t[0] == u { 0 } else if t[1] == u { 1 } else { 2 };
            for d in 1..3 {
                let (n, wn, wu, m) = (t[(c + d) % 3], w[(c + d) % 3], w[c], self.m[ti as usize]);
                if let Some(e) = ring.iter_mut().find(|e| e.n == n) {
                    e.count += 1;
                    e.pin |= self.hard && (e.wu != wu || e.wn != wn);
                    e.seam |= e.pin || e.m != m;
                } else {
                    ring.push(Edge { n, count: 1, seam: false, pin: false, wu, wn, m });
                }
            }
        }
    }

    fn cost(&self, u: u32, v: u32) -> (f64, f64) {
        let (a, b, x) = (&self.q[u as usize], &self.q[v as usize], self.p[v as usize]);
        let q = |i: usize| a[i] + b[i];
        let r = q(0) * x[0] * x[0]
            + q(1) * x[1] * x[1]
            + q(2) * x[2] * x[2]
            + 2.0 * (q(3) * x[0] * x[1] + q(4) * x[0] * x[2] + q(5) * x[1] * x[2])
            + 2.0 * (q(6) * x[0] + q(7) * x[1] + q(8) * x[2])
            + q(9);
        let e2 = if q(10) > 0.0 { r.max(0.0) / q(10) } else { 0.0 };
        let d = sub(self.p[u as usize], x);
        (e2, e2 + 1e-4 * dot(d, d))
    }

    fn push(&mut self, u: u32, v: u32) {
        if self.lock[u as usize] {
            return;
        }
        let key = self.cost(u, v).1;
        self.heap.push(Reverse((key.to_bits(), u, v, self.stamp[u as usize], self.stamp[v as usize], 0)));
    }

    // Decide a half-edge collapse u -> v and fill the wedge map.
    fn check(&mut self, u: u32, v: u32) -> bool {
        let mut ring = std::mem::take(&mut self.ring);
        self.ring_of(u, &mut ring);
        let ok = self.check_ring(u, v, &ring);
        self.ring = ring;
        ok
    }

    fn check_ring(&mut self, u: u32, v: u32, ring: &[Edge]) -> bool {
        let Some(e) = ring.iter().find(|e| e.n == v) else { why!(0); return false };
        let hard = self.hard && !(self.loose && self.cross);
        let mut pins = 0;
        let mut features = 0;
        for r in ring {
            if r.count > 2 && !self.loose {
                why!(1);
                return false;
            }
            features += (r.count != 2 || r.pin) as u32;
            pins += r.pin as u32;
        }
        // An open border or kept chart seam only slides along its own line.
        // Material borders move freely; their planes in the quadric price it.
        if features != 0 && !(features == 2 && (e.count != 2 || e.pin)) && !(self.loose && (self.cross || pins == 0 || pins == 2 && e.pin)) {
            why!(2);
            return false;
        }
        self.other.clear();
        for &ti in &self.vt[v as usize] {
            for &x in &self.t[ti as usize] {
                if x != v && !self.other.contains(&x) {
                    self.other.push(x);
                }
            }
        }
        let common = ring.iter().filter(|r| r.n != v && self.other.contains(&r.n)).count() as u32;
        if common != e.count && !self.loose {
            why!(3);
            return false;
        }
        self.map.clear();
        self.nmap.clear();
        for &ti in &self.vt[u as usize] {
            let (t, a, ct, cn) = (self.t[ti as usize], self.a[ti as usize], self.ct[ti as usize], self.cn[ti as usize]);
            if let Some(cv) = t.iter().position(|&x| x == v) {
                let cu = t.iter().position(|&x| x == u).unwrap();
                if let Some(m) = self.map.iter().find(|m| m.0 == ct[cu]) {
                    if hard && m.2 != ct[cv] {
                        why!(4);
                        return false;
                    }
                } else {
                    self.map.push((ct[cu], a[cv][0], ct[cv]));
                }
                if !self.nmap.iter().any(|m| m.0 == cn[cu]) {
                    self.nmap.push((cn[cu], a[cv][1], cn[cv]));
                }
            }
        }
        let (pu, pv) = (self.p[u as usize], self.p[v as usize]);
        for &ti in &self.vt[u as usize] {
            let (t, w) = (self.t[ti as usize], self.ct[ti as usize]);
            if t.contains(&v) {
                continue;
            }
            let c = t.iter().position(|&x| x == u).unwrap();
            if hard && !self.map.iter().any(|m| m.0 == w[c]) {
                why!(5);
                return false;
            }
            let (a, b) = (self.p[t[(c + 1) % 3] as usize], self.p[t[(c + 2) % 3] as usize]);
            let n0 = cross(sub(a, pu), sub(b, pu));
            let n1 = cross(sub(a, pv), sub(b, pv));
            let d = dot(n0, n1);
            if d <= 0.0 || d * d < 0.04 * dot(n0, n0) * dot(n1, n1) {
                why!(6);
                return false;
            }
        }
        true
    }

    // Connected parts with no locked vertex, smallest first, keyed by the
    // squared error of removing one.
    fn islands(&mut self, nv: usize) {
        self.comp.clear();
        self.comp.extend(0..nv as u32);
        fn find(c: &mut [u32], mut x: u32) -> u32 {
            while c[x as usize] != x {
                c[x as usize] = c[c[x as usize] as usize];
                x = c[x as usize];
            }
            x
        }
        for ti in 0..self.t.len() {
            let t = self.t[ti];
            let a = find(&mut self.comp, t[0]);
            for k in 1..3 {
                let b = find(&mut self.comp, t[k]);
                self.comp[b as usize] = a;
            }
        }
        // (min, max, locked, area) per part, in order of first sight.
        let mut boxes: Vec<([f64; 3], [f64; 3], bool, f64)> = Vec::new();
        let mut slot = vec![NONE; nv];
        for v in 0..nv {
            let r = find(&mut self.comp, v as u32) as usize;
            if slot[r] == NONE {
                slot[r] = boxes.len() as u32;
                boxes.push(([f64::MAX; 3], [f64::MIN; 3], false, 0.0));
            }
            let b = &mut boxes[slot[r] as usize];
            for a in 0..3 {
                b.0[a] = b.0[a].min(self.p[v][a]);
                b.1[a] = b.1[a].max(self.p[v][a]);
            }
            b.2 |= self.lock[v];
        }
        let roots: Vec<u32> = (0..nv as u32).map(|v| find(&mut self.comp, v)).collect();
        for v in 0..nv {
            self.comp[v] = slot[roots[v] as usize];
        }
        for t in &self.t {
            let (a, b, c) = (self.p[t[0] as usize], self.p[t[1] as usize], self.p[t[2] as usize]);
            let n = cross(sub(b, a), sub(c, a));
            boxes[self.comp[t[0] as usize] as usize].3 += dot(n, n).sqrt() * 0.5;
        }
        self.isles.clear();
        for (i, b) in boxes.iter().enumerate() {
            if !b.2 {
                // Area over length is the width of what disappears: a thin
                // bar is gone when its thickness is, a plate or a block
                // only when all of it is. Never more than the diagonal.
                let d = sub(b.1, b.0);
                let d2 = dot(d, d);
                let e2 = if d2 > 0.0 { (b.3 * b.3 / d2).min(d2) } else { 0.0 };
                self.isles.push((e2.to_bits(), i as u32));
            }
        }
        self.isles.sort_unstable();
    }

    /// Collapse towards `target` triangles. Returns the largest accepted
    /// quadric error (area-weighted RMS distance, in mesh units).
    #[allow(clippy::too_many_arguments)]
    pub fn run(
        &mut self,
        pos: &[f32],
        ids: [&[u32]; 3],
        hard: bool,
        locked: &[bool],
        tris: &[[u32; 3]],
        attr: &[Attr],
        mats: &[u32],
        target: usize,
        out: &mut Vec<T>,
    ) -> f32 {
        if self.lmap.len() < locked.len() {
            self.lmap.resize(locked.len(), NONE);
        }
        self.p.clear();
        self.lock.clear();
        self.t.clear();
        self.w.clear();
        self.a.clear();
        self.ct.clear();
        self.cn.clear();
        self.rep.clear();
        self.m.clear();
        self.heap.clear();
        self.hard = hard;
        self.loose = false;
        self.cross = false;
        let [pid, tid, nid] = ids;
        let mut globals: Vec<u32> = Vec::new();
        let origin = p3(pos, tris[0][0]);
        for (i, t) in tris.iter().enumerate() {
            let mut l = [0u32; 3];
            for c in 0..3 {
                let g = pid[t[c] as usize] as usize;
                if self.lmap[g] == NONE {
                    self.lmap[g] = self.p.len() as u32;
                    globals.push(g as u32);
                    let p = p3(pos, t[c]);
                    self.p.push([(p[0] - origin[0]) as f64, (p[1] - origin[1]) as f64, (p[2] - origin[2]) as f64]);
                    self.lock.push(locked[g]);
                    self.rep.push(t[c]);
                }
                l[c] = self.lmap[g];
            }
            let a = attr[i];
            self.t.push(l);
            self.w.push(*t);
            self.a.push(a);
            self.ct.push([tid[a[0][0] as usize], tid[a[1][0] as usize], tid[a[2][0] as usize]]);
            self.cn.push([nid[a[0][1] as usize], nid[a[1][1] as usize], nid[a[2][1] as usize]]);
            self.m.push(mats[i]);
        }
        for g in globals {
            self.lmap[g as usize] = NONE;
        }
        let nv = self.p.len();
        for v in self.vt.iter_mut().take(nv) {
            v.clear();
        }
        if self.vt.len() < nv {
            self.vt.resize_with(nv, Vec::new);
        }
        self.q.clear();
        self.q.resize(nv, [0.0; 11]);
        self.stamp.clear();
        self.stamp.resize(nv, 0);
        self.alive.clear();
        self.alive.resize(tris.len(), true);
        for ti in 0..self.t.len() {
            let t = self.t[ti];
            let (a, b, c) = (self.p[t[0] as usize], self.p[t[1] as usize], self.p[t[2] as usize]);
            let n = cross(sub(b, a), sub(c, a));
            let len = dot(n, n).sqrt();
            for &x in &t {
                self.vt[x as usize].push(ti as u32);
            }
            if len > 0.0 {
                let n = [n[0] / len, n[1] / len, n[2] / len];
                let d = -dot(n, a);
                for &x in &t {
                    plane(&mut self.q[x as usize], n, d, len * 0.5);
                }
            }
        }
        // Hold open borders and attribute or material seams in place with
        // planes through each feature edge, perpendicular to its face.
        let mut ring = std::mem::take(&mut self.ring);
        for u in 0..nv as u32 {
            self.ring_of(u, &mut ring);
            for e in ring.iter().filter(|e| e.n > u && (e.count != 2 || e.seam)) {
                for &ti in &self.vt[u as usize] {
                    let t = self.t[ti as usize];
                    if !t.contains(&e.n) {
                        continue;
                    }
                    let (a, b, c) = (self.p[t[0] as usize], self.p[t[1] as usize], self.p[t[2] as usize]);
                    let face = cross(sub(b, a), sub(c, a));
                    let edge = sub(self.p[e.n as usize], self.p[u as usize]);
                    let n = cross(edge, face);
                    let len = dot(n, n).sqrt();
                    if len > 0.0 {
                        let n = [n[0] / len, n[1] / len, n[2] / len];
                        let d = -dot(n, self.p[u as usize]);
                        let w = 2.0 * dot(edge, edge);
                        plane(&mut self.q[u as usize], n, d, w);
                        plane(&mut self.q[e.n as usize], n, d, w);
                    }
                }
            }
        }
        for u in 0..nv as u32 {
            self.ring_of(u, &mut ring);
            for i in 0..ring.len() {
                self.push(u, ring[i].n);
            }
        }
        self.islands(nv);
        let mut live = tris.len();
        let mut worst = 0f64;
        let mut isle = 0;
        while live > target {
            // Collapses keep every shell alive, so a mesh of many small closed
            // parts stalls. A part no other group touches may go once its
            // whole extent is the cheapest error left.
            let top = self.heap.peek().map_or(u64::MAX, |r| r.0 .0);
            if isle < self.isles.len() && self.isles[isle].0 <= top {
                let (size, c) = self.isles[isle];
                isle += 1;
                let mut gone = 0;
                for ti in 0..self.t.len() {
                    if self.alive[ti] && self.comp[self.t[ti][0] as usize] == c {
                        self.alive[ti] = false;
                        gone += 1;
                        for x in self.t[ti] {
                            self.vt[x as usize].clear();
                            self.stamp[x as usize] += 1;
                        }
                    }
                }
                if gone != 0 {
                    #[cfg(trace)]
                    if top == u64::MAX || f64::from_bits(size) > 4.0 * worst {
                        eprintln!("    part of {gone} triangles removed, error {:.4} (worst collapse so far {:.4}, {})", f64::from_bits(size).sqrt(), worst.sqrt(), if top == u64::MAX { "nothing else left" } else { "cheapest left" });
                    }
                    live -= gone;
                    worst = worst.max(f64::from_bits(size));
                }
                continue;
            }
            let Some(Reverse((key, u, v, su, sv, loose))) = self.heap.pop() else { break };
            if self.stamp[u as usize] != su || self.stamp[v as usize] != sv {
                continue;
            }
            self.loose = loose != 0;
            self.cross = loose == 2;
            if !self.check(u, v) {
                if self.permissive && loose == 0 {
                    self.heap.push(Reverse(((f64::from_bits(key) * LOOSE).to_bits(), u, v, su, sv, 1)));
                } else if self.seams && loose == 1 {
                    self.heap.push(Reverse(((f64::from_bits(key) * (CROSS / LOOSE)).to_bits(), u, v, su, sv, 2)));
                }
                continue;
            }
            worst = worst.max(self.cost(u, v).0);
            let fan = std::mem::take(&mut self.vt[u as usize]);
            for &ti in &fan {
                let t = self.t[ti as usize];
                let c = t.iter().position(|&x| x == u).unwrap();
                if t.contains(&v) {
                    self.alive[ti as usize] = false;
                    live -= 1;
                    for &x in &t {
                        if x != u {
                            self.vt[x as usize].retain(|&k| k != ti);
                        }
                    }
                } else {
                    let ti = ti as usize;
                    self.t[ti][c] = v;
                    self.w[ti][c] = self.rep[v as usize];
                    // Follow the chart and smoothing group onto v when the
                    // collapsed edge carried them; otherwise keep the corner's own.
                    if let Some(m) = self.map.iter().find(|m| m.0 == self.ct[ti][c]) {
                        self.a[ti][c][0] = m.1;
                        self.ct[ti][c] = m.2;
                    }
                    if let Some(m) = self.nmap.iter().find(|m| m.0 == self.cn[ti][c]) {
                        self.a[ti][c][1] = m.1;
                        self.cn[ti][c] = m.2;
                    }
                    self.vt[v as usize].push(ti as u32);
                }
            }
            let qu = self.q[u as usize];
            for i in 0..11 {
                self.q[v as usize][i] += qu[i];
            }
            self.stamp[u as usize] += 1;
            self.stamp[v as usize] += 1;
            self.ring_of(v, &mut ring);
            for i in 0..ring.len() {
                self.push(v, ring[i].n);
                self.push(ring[i].n, v);
            }
        }
        self.ring = ring;
        for ti in 0..self.t.len() {
            if self.alive[ti] {
                out.push(T { w: self.w[ti], a: self.a[ti], c: centroid(pos, self.w[ti]), m: self.m[ti] });
            }
        }
        worst.sqrt() as f32
    }
}

// Greedy groups of clusters that share the most welded vertices.
fn group(clusters: &[Cluster], current: &[u32], pid: &[u32], seen: &mut [u32]) -> Vec<Vec<u32>> {
    let n = current.len();
    let mut inc: Vec<u64> = Vec::new();
    for s in seen.iter_mut() {
        *s = NONE;
    }
    for (i, &c) in current.iter().enumerate() {
        for t in &clusters[c as usize].tris {
            for &w in t {
                let p = pid[w as usize];
                if seen[p as usize] != i as u32 {
                    seen[p as usize] = i as u32;
                    inc.push((p as u64) << 32 | i as u64);
                }
            }
        }
    }
    inc.sort_unstable();
    let mut pairs: Vec<u64> = Vec::new();
    let mut s = 0;
    while s < inc.len() {
        let mut e = s + 1;
        while e < inc.len() && inc[e] >> 32 == inc[s] >> 32 {
            e += 1;
        }
        for a in s..e {
            for b in a + 1..e {
                let (x, y) = (inc[a] & 0xffff_ffff, inc[b] & 0xffff_ffff);
                pairs.push(x << 32 | y);
                pairs.push(y << 32 | x);
            }
        }
        s = e;
    }
    pairs.sort_unstable();
    let mut start = vec![0u32; n + 1];
    let mut adj: Vec<(u32, u32)> = Vec::new();
    let mut s = 0;
    while s < pairs.len() {
        let mut e = s + 1;
        while e < pairs.len() && pairs[e] == pairs[s] {
            e += 1;
        }
        adj.push((pairs[s] as u32, (e - s) as u32));
        start[(pairs[s] >> 32) as usize + 1] += 1;
        s = e;
    }
    for i in 0..n {
        start[i + 1] += start[i];
    }
    let near = |i: u32| &adj[start[i as usize] as usize..start[i as usize + 1] as usize];
    let mut owner = vec![NONE; n];
    let mut groups: Vec<Vec<u32>> = Vec::new();
    let mut cand: Vec<(u32, u32)> = Vec::new();
    for seed in 0..n as u32 {
        if owner[seed as usize] != NONE {
            continue;
        }
        let g = groups.len() as u32;
        let mut members = vec![seed];
        owner[seed as usize] = g;
        cand.clear();
        cand.extend_from_slice(near(seed));
        while members.len() < GROUP {
            let mut best: Option<(u32, u32)> = None;
            for &(c, w) in &cand {
                if owner[c as usize] == NONE && best.map_or(true, |b| w > b.1 || w == b.1 && c < b.0) {
                    best = Some((c, w));
                }
            }
            let Some((c, _)) = best else { break };
            owner[c as usize] = g;
            members.push(c);
            for &(x, w) in near(c) {
                if let Some(k) = cand.iter_mut().find(|k| k.0 == x) {
                    k.1 += w;
                } else {
                    cand.push((x, w));
                }
            }
        }
        groups.push(members);
    }
    // Fold leftovers into their best-connected neighbour, so few groups
    // are a single cluster with every border vertex locked.
    for g in 0..groups.len() {
        if groups[g].is_empty() || groups[g].len() >= GROUP / 2 {
            continue;
        }
        cand.clear();
        for &c in &groups[g] {
            for &(x, w) in near(c) {
                let o = owner[x as usize];
                if o == g as u32 || groups[o as usize].len() + groups[g].len() > GROUP * 3 / 2 {
                    continue;
                }
                if let Some(k) = cand.iter_mut().find(|k| k.0 == o) {
                    k.1 += w;
                } else {
                    cand.push((o, w));
                }
            }
        }
        let mut best: Option<(u32, u32)> = None;
        for &(o, w) in &cand {
            if best.map_or(true, |b| w > b.1 || w == b.1 && o < b.0) {
                best = Some((o, w));
            }
        }
        if let Some((o, _)) = best {
            let moved = std::mem::take(&mut groups[g]);
            for &c in &moved {
                owner[c as usize] = o;
            }
            groups[o as usize].extend(moved);
        }
    }
    groups.retain(|g| !g.is_empty());
    groups.iter().map(|g| g.iter().map(|&i| current[i as usize]).collect()).collect()
}

/// `seams`: 0 decides from the mesh, 1 lets UV charts slide, 2 keeps them.
// How a group's error joins the largest of its members': 0 adds them (no
// group can then claim less than its surface is off by), 1 adds their
// squares (collapses of different levels rarely move one place the same
// way), 2 keeps the larger. All three never fall towards the root.
pub fn join(child: f32, own: f32, how: u32) -> f32 {
    match how {
        1 => (child * child + own * own).sqrt().max(child),
        2 => child.max(own),
        _ => child + own,
    }
}

pub fn build(pos: &[f32], nrm: &[f32], uv: &[f32], idx: &[u32], mat: &[u32], seams: u32, how: u32) -> Dag {
    let (pid, npos) = weld(pos, &[], 0);
    let (tid, charts) = weld(pos, uv, 2);
    let (nid, _) = weld(pos, nrm, 3);
    // An atlas with a chart per face or two would lock every vertex; such
    // UVs cannot survive simplification as charts anyway.
    #[cfg(trace)]
    let seams = std::env::var("SEAMS").ok().and_then(|s| s.parse().ok()).unwrap_or(seams);
    let hard = !uv.is_empty() && (seams == 2 || seams == 0 && charts <= npos * 2);
    #[cfg(trace)]
    eprintln!("{} positions, {} charts, hard {hard}", npos, charts);
    let mut ts: Vec<T> = Vec::with_capacity(idx.len() / 3);
    let mut dropped = 0;
    for (i, t) in idx.chunks_exact(3).enumerate() {
        let w = [t[0], t[1], t[2]];
        let p = [pid[w[0] as usize], pid[w[1] as usize], pid[w[2] as usize]];
        if p[0] == p[1] || p[1] == p[2] || p[0] == p[2] {
            dropped += 1;
            continue;
        }
        ts.push(T { w, a: [[w[0]; 2], [w[1]; 2], [w[2]; 2]], c: centroid(pos, w), m: if mat.is_empty() { 0 } else { mat[i] } });
    }
    let mut parts = Vec::new();
    split(&mut ts, &mut parts);
    let mut clusters: Vec<Cluster> = parts
        .drain(..)
        .map(|(tris, attr, mat)| {
            let sphere = bounds(pos, &tris);
            // Leaves carry -1 so an exact cut can ask for them alone.
            Cluster { tris, attr, mat, level: 0, sphere, err: -1.0, group: NONE, psphere: [0.0; 4], perr: f32::INFINITY, pgroup: NONE }
        })
        .collect();
    let mut group_err: Vec<f32> = Vec::new();
    let mut current: Vec<u32> = (0..clusters.len() as u32).collect();
    let mut seen = vec![NONE; npos];
    let mut owner = vec![NONE; npos];
    let mut locked = vec![false; npos];
    let mut simp = Simp::default();
    simp.permissive = how & 4 != 0;
    simp.seams = how & 8 != 0;
    let mut levels = 0;
    let (mut tris, mut attr, mut mats, mut out, mut spheres) = (Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new());
    while !current.is_empty() && levels < 48 {
        let groups = group(&clusters, &current, &pid, &mut seen);
        for x in owner.iter_mut() {
            *x = NONE;
        }
        for x in locked.iter_mut() {
            *x = false;
        }
        for (g, members) in groups.iter().enumerate() {
            for &c in members {
                for t in &clusters[c as usize].tris {
                    for &w in t {
                        let p = pid[w as usize] as usize;
                        if owner[p] == NONE {
                            owner[p] = g as u32;
                        } else if owner[p] != g as u32 {
                            locked[p] = true;
                        }
                    }
                }
            }
        }
        let mut next: Vec<u32> = Vec::new();
        let mut progress = false;
        for members in &groups {
            tris.clear();
            attr.clear();
            mats.clear();
            spheres.clear();
            let mut err = 0f32;
            for &c in members {
                let c = &clusters[c as usize];
                tris.extend_from_slice(&c.tris);
                attr.extend_from_slice(&c.attr);
                mats.resize(tris.len(), c.mat);
                spheres.push(c.sphere);
                err = err.max(c.err);
            }
            out.clear();
            let e = simp.run(pos, [&pid, &tid, &nid], hard, &locked, &tris, &attr, &mats, tris.len() / 2, &mut out);
            if out.len() * 5 > tris.len() * 4 {
                #[cfg(trace)]
                eprintln!("  kept: {} clusters {} -> {} triangles, locked {}", members.len(), tris.len(), out.len(), locked.iter().filter(|&&l| l).count());
                next.extend_from_slice(members);
                continue;
            }
            progress = true;
            let g = group_err.len() as u32;
            let sphere = enclose(&spheres);
            let err = join(err, e, how & 3);
            group_err.push(err);
            let level = members.iter().map(|&c| clusters[c as usize].level).max().unwrap() + 1;
            for &c in members {
                let c = &mut clusters[c as usize];
                c.psphere = sphere;
                c.perr = err;
                c.pgroup = g;
            }
            parts.clear();
            split(&mut out, &mut parts);
            for (tris, attr, mat) in parts.drain(..) {
                next.push(clusters.len() as u32);
                clusters.push(Cluster { tris, attr, mat, level, sphere, err, group: g, psphere: [0.0; 4], perr: f32::INFINITY, pgroup: NONE });
            }
        }
        #[cfg(trace)]
        {
            let w: Vec<u32> = WHY.iter().map(|x| x.swap(0, std::sync::atomic::Ordering::Relaxed)).collect();
            eprintln!("level {levels}: {} groups, {} clusters next, refused {:?}", groups.len(), next.len(), w);
        }
        if !progress {
            break;
        }
        current = next;
        levels += 1;
    }
    Dag { clusters, group_err, levels, dropped, hard }
}
