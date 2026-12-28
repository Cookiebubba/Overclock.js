#![no_std]

mod encoder;

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

// A private, synchronous instance per worker. Each row group starts at
// a block boundary. Partial last rows/columns are replicated by the kernel.
const BLOCKS: usize = 4096;
#[repr(align(16))]
pub struct Plane<const N: usize>([u8; N]);
#[no_mangle]
pub static mut INPUT: Plane<{ BLOCKS * 64 }> = Plane([0; BLOCKS * 64]);
#[no_mangle]
pub static mut OUTPUT: Plane<{ BLOCKS * 16 }> = Plane([0; BLOCKS * 16]);

#[no_mangle]
pub extern "C" fn encode(width: usize, height: usize, surface: u32) -> usize {
    if !(1..=BLOCKS * 4).contains(&width) || !(1..=BLOCKS * 4).contains(&height) || surface > 1 {
        return 0;
    }
    let count = width.div_ceil(4) * height.div_ceil(4);
    if count > BLOCKS {
        return 0;
    }
    // SAFETY: planes are disjoint, bounds checked above, memory is not
    // shared and no imports can re-enter the kernel during this call.
    unsafe {
        let src = &INPUT.0[..width * height * 4];
        let dst = &mut OUTPUT.0[..count * 16];
        encoder::encode_level(src, width, height, surface != 0, dst);
    }
    count * 16
}
