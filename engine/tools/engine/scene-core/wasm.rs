// Raw exports, no bindings and no imports. The host copies a mesh into
// memory from `alloc`, calls `cook`, reads `output()` and releases both.
mod dag;
mod field;
mod pack;
mod page;

static mut OUT: Vec<u32> = Vec::new();

#[no_mangle]
pub extern "C" fn alloc(words: usize) -> *mut u32 {
    let mut v = Vec::<u32>::with_capacity(words.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// # Safety
/// `ptr` must come from `alloc(words)` and not be used again.
#[no_mangle]
pub unsafe extern "C" fn release(ptr: *mut u32, words: usize) {
    drop(Vec::from_raw_parts(ptr, 0, words.max(1)));
}

/// # Safety
/// `ptr` must address `words` initialized words from `alloc`.
#[no_mangle]
pub unsafe extern "C" fn cook(ptr: *const u32, words: usize) -> usize {
    let out = pack::cook(std::slice::from_raw_parts(ptr, words));
    let n = out.len();
    // Single-threaded module; nothing can re-enter during a call.
    *(&raw mut OUT) = out;
    n
}

/// # Safety
/// Both pointers must address that many initialized words from `alloc`.
#[no_mangle]
pub unsafe extern "C" fn pack_dag(ptr: *const u32, words: usize, dag: *const u32, dag_words: usize) -> usize {
    let out = pack::cook_external(std::slice::from_raw_parts(ptr, words), std::slice::from_raw_parts(dag, dag_words));
    let n = out.len();
    *(&raw mut OUT) = out;
    n
}

/// # Safety
/// `ptr` must address `words` initialized words from `alloc`.
#[no_mangle]
pub unsafe extern "C" fn encode_page(ptr: *const u32, words: usize) -> usize {
    let out = page::encode(std::slice::from_raw_parts(ptr, words));
    let n = out.len();
    *(&raw mut OUT) = out;
    n
}

/// # Safety
/// `ptr` must address `words` initialized words from `alloc`.
#[no_mangle]
pub unsafe extern "C" fn decode_page(ptr: *const u32, words: usize) -> usize {
    let out = page::decode(std::slice::from_raw_parts(ptr, words));
    let n = out.len();
    *(&raw mut OUT) = out;
    n
}

/// # Safety
/// `ptr` must address `words` initialized words from `alloc`.
#[no_mangle]
pub unsafe extern "C" fn field(ptr: *const u32, words: usize, voxel: f32, max_dim: u32) -> usize {
    let out = pack::field(std::slice::from_raw_parts(ptr, words), voxel, max_dim);
    let n = out.len();
    *(&raw mut OUT) = out;
    n
}

#[no_mangle]
pub extern "C" fn output() -> *const u32 {
    unsafe { (*(&raw const OUT)).as_ptr() }
}

#[no_mangle]
pub extern "C" fn clear() {
    unsafe { *(&raw mut OUT) = Vec::new() }
}
