// rustc --target wasm32-unknown-unknown --crate-type cdylib -C opt-level=3 -C panic=abort -C strip=symbols tools/occlusion.rs -o js/occlusion.wasm
#![no_std]

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! { core::arch::wasm32::unreachable() }

// Single-threaded scratch buffer. JS writes 8 sets of 5 planes, then
// [min xyz, max xyz, -1] boxes or [center xyz, unused xyz, radius] spheres.
const LIMIT: usize = 4096;
#[no_mangle]
pub static mut INPUT: [f64; 160 + LIMIT * 7] = [0.; 160 + LIMIT * 7];
#[no_mangle]
pub static mut HIDDEN: [u8; LIMIT] = [0; LIMIT];

#[no_mangle]
pub unsafe extern "C" fn test(count: usize, blockers: usize) {
    let data = &*core::ptr::addr_of!(INPUT);
    let output = &mut *core::ptr::addr_of_mut!(HIDDEN);
    for (flag, b) in output[..count].iter_mut().zip(data[160..].chunks_exact(7)) {
        *flag = 0;
        let is_box = b[6] < 0.;
        let margin = if is_box { 0.05 } else { b[6] + 0.05 };
        'outer: for volume in data[..blockers*20].chunks_exact(20) {
            for p in volume.rchunks_exact(4) {
                let x = if is_box && p[0] < 0. { b[3] } else { b[0] };
                let y = if is_box && p[1] < 0. { b[4] } else { b[1] };
                let z = if is_box && p[2] < 0. { b[5] } else { b[2] };
                if !(p[0]*x + p[1]*y + p[2]*z + p[3] > margin) { continue 'outer; }
            }
            *flag = 1;
            break;
        }
    }
}
