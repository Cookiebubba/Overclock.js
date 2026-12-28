// Native twin of the Wasm module for cooks and parity: scene-core in out
mod dag;
mod field;
mod pack;
use std::io::{Read, Write};

fn main() {
    let mut args: Vec<String> = std::env::args().collect();
    // scene-core [--field voxel max_dim] in out
    let mut field = None;
    if args.len() == 6 && args[1] == "--field" {
        field = Some((args[2].parse::<f32>().expect("voxel"), args[3].parse::<u32>().expect("max_dim")));
        args.drain(1..4);
    }
    if args.len() != 3 {
        eprintln!("usage: scene-core [--field voxel max_dim] <mesh.hwm> <out>");
        std::process::exit(2);
    }
    let mut bytes = Vec::new();
    std::fs::File::open(&args[1]).and_then(|mut f| f.read_to_end(&mut bytes)).expect("read mesh");
    let words: Vec<u32> = bytes.chunks_exact(4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
    let start = std::time::Instant::now();
    let out = match field {
        Some((voxel, max_dim)) => pack::field(&words, voxel, max_dim),
        None => pack::cook(&words),
    };
    if out.is_empty() {
        eprintln!("invalid mesh");
        std::process::exit(1);
    }
    eprintln!("{} ms", start.elapsed().as_millis());
    let mut raw = Vec::with_capacity(out.len() * 4);
    for w in &out {
        raw.extend_from_slice(&w.to_le_bytes());
    }
    std::fs::File::create(&args[2]).and_then(|mut f| f.write_all(&raw)).expect("write pages");
}
