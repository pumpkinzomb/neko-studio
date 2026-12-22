//! One pass over decoded BGR8. Do not approximate borderline dark frames.
fn luma(row: &[u8], x: usize) -> u32 {
    let p = &row[x * 3..];
    (3735 * p[0] as u32 + 19235 * p[1] as u32 + 9798 * p[2] as u32 + 16384) >> 15
}

fn scan(bgr: &[u8], w: usize, h: usize, y0: usize, step: usize) -> (bool, usize) {
    // Each channel contributes >= .114 before rounding. Once even this
    // lower bound is bright, no need to allocate a downscaled gray image.
    let mut sum = 0u64;
    let threshold = (w * h) as u64 * 100;
    for block in bgr.chunks(8192) {
        sum += block.iter().map(|&v| v as u64).sum::<u64>();
        if sum > threshold {
            break;
        }
    }
    let candidate = sum <= threshold;
    if w < 80 || h < 40 {
        return (candidate, 0);
    }
    let stride = (w / 360).max(1);
    let columns = ((w + stride - 1) / stride) as f64;
    let mut best = (0, 0, 0);
    for y in y0..h - step {
        let upper = &bgr[y * 3 * w..];
        let lower = &bgr[(y + step) * 3 * w..];
        let (mut hits, mut prev, mut run, mut longest) = (0, 0, 0, 0);
        for (index, x) in (0..w).step_by(stride).enumerate() {
            if luma(upper, x) > 180 && luma(lower, x) < 130 {
                hits += 1;
                run = if index - prev > 3 { 1 } else { run + 1 };
                longest = longest.max(run);
                prev = index;
            }
        }
        if hits > best.0 {
            best = (hits, longest, y);
        }
    }
    let edge = if best.0 as f64 >= 0.30 * columns && best.1 as f64 >= 0.105 * columns {
        best.2
    } else {
        0
    };
    (candidate, edge)
}

/// # Safety
/// Caller lends exactly len contiguous BGR bytes for this call only.
/// Return -1 for invalid input; bit 0 means check darkness, high bits are the banner row.
#[no_mangle]
pub unsafe extern "C" fn neko_review_v1(
    ptr: *const u8, len: usize, w: usize, h: usize, y0: usize, step: usize,
) -> i32 {
    if ptr.is_null() || !(1..=16384).contains(&w) || !(1..=16384).contains(&h)
        || len != w * h * 3 || y0 >= h || step > h {
        return -1;
    }
    let (candidate, row) = scan(std::slice::from_raw_parts(ptr, len), w, h, y0, step);
    (row as i32) * 2 + candidate as i32
}

#[test]
fn dark_and_banner() {
    let mut bytes = vec![0u8; 120 * 100 * 3];
    assert_eq!(scan(&bytes, 120, 100, 67, 2), (true, 0));
    bytes[..80 * 120 * 3].fill(255);
    assert_eq!(scan(&bytes, 120, 100, 67, 2), (false, 78));
    assert_eq!(unsafe { neko_review_v1(bytes.as_ptr(), 0, 120, 100, 67, 2) }, -1);
}
