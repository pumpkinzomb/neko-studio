// rustc --edition=2021 --target wasm32-unknown-unknown --crate-type cdylib -C opt-level=3 -C panic=abort -C strip=symbols audio-engine/tempo.rs -o src/tempo.wasm
// The detector separates peaks by >=95 ms. 8192 pairs cover 600 s of audio.
use std::cell::RefCell;
thread_local! {
    static HITS: RefCell<Vec<f64>> = RefCell::new(vec![0.; 8192*2]);
    static BEST: RefCell<f64> = const {RefCell::new(0.)};
}
#[no_mangle]
pub extern "C" fn pairs() -> *mut f64 { HITS.with(|h| h.borrow_mut().as_mut_ptr()) }
#[no_mangle]
pub extern "C" fn score() -> f64 { BEST.with(|b| *b.borrow()) }
#[no_mangle]
pub extern "C" fn tempo(count: usize, weight: f64) -> f64 {
    HITS.with(|h| {
        let samples = h.borrow();
        let mut best = 0.;
        let mut bpm = 0.;
        for k in 700..=1800 {
            let (mut x, mut y, mut u, mut v) = (0., 0., 0., 0.);
            for hit in samples[..count.min(8192)*2].chunks_exact(2) {
                let (s,c) = (hit[0]*k as f64*std::f64::consts::PI/300.).sin_cos();
                let power = hit[1];
                x += power*c; y += power*s;
                u += power*(2.*c*c-1.); v += power*2.*s*c;
            }
            let score = (x.hypot(y)+0.48*u.hypot(v))/weight;
            if score > best { best = score; bpm = k as f64/10.; }
        }
        BEST.with(|b| *b.borrow_mut() = best);
        bpm
    })
}
