mod encoder;

use std::io::{self, Read, Write};

// One process per chain. Keep only one source and destination mip resident.
fn main() -> io::Result<()> {
    let mut input = io::stdin().lock();
    let mut output = io::stdout().lock();
    let mut header = [0u8; 16];
    input.read_exact(&mut header)?;
    let word = |i: usize| u32::from_le_bytes(header[i..i + 4].try_into().unwrap()) as usize;
    let (mut w, mut h, material) = (word(4), word(8), word(12));
    if &header[..4] != b"BC71"
        || !(1..=8192).contains(&w)
        || !(1..=8192).contains(&h)
        || material > 1
    {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let mut pixels = vec![0; w * h * 4];
    let mut blocks = vec![0; w.div_ceil(4) * h.div_ceil(4) * 16];
    loop {
        let src = &mut pixels[..w * h * 4];
        let dst = &mut blocks[..w.div_ceil(4) * h.div_ceil(4) * 16];
        input.read_exact(src)?;
        encoder::encode_level(src, w, h, material != 0, dst);
        output.write_all(dst)?;
        if w == 1 && h == 1 {
            return output.flush();
        }
        w = (w / 2).max(1);
        h = (h / 2).max(1);
    }
}
