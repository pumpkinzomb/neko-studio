//! Offline timing and encoder control.
mod cache;
mod captions;
mod filters;
mod layers;
mod pieces;
mod motion;
#[cfg(unix)]
mod process;
mod schedule;
mod review;
mod speech;
fn plan(input: &[u64], fps: u32, output: &mut [u64]) -> bool {
    if !matches!(fps, 24 | 25 | 30 | 50 | 60)
        || input.len() % 2 != 0
        || output.len() != input.len() / 2 * 3
        || input.last() != Some(&0)
    {
        return false;
    }
    // Bound all arithmetic before multiplication. 5000 shots, <= 1h+1s each.
    let frame = |ms: u64| (ms * u64::from(fps) + 500) / 1000;
    let mut cursor = 0;
    for (pair, row) in input.chunks_exact(2).zip(output.chunks_exact_mut(3)) {
        let (duration, overlap) = (pair[0], pair[1]);
        if !(1..=3_601_000).contains(&duration) || overlap > duration / 2 {
            return false;
        }
        let start = frame(cursor);
        let end = frame(cursor + duration);
        cursor += duration - overlap;
        row.copy_from_slice(&[start, end - start, end - frame(cursor)]);
    }
    true
}

/// # Safety
/// Caller owns aligned, non-overlapping arrays of 2*n readable and 3*n writable
/// u64s for this call. No pointers are retained. Input is duration, tail overlap.
#[no_mangle]
pub unsafe extern "C" fn neko_plan_v1(
    input: *const u64,
    n: usize,
    fps: u32,
    out: *mut u64,
) -> bool {
    if input.is_null() || out.is_null() || !(1..=5000).contains(&n) {
        return false;
    }
    plan(
        std::slice::from_raw_parts(input, n * 2),
        fps,
        std::slice::from_raw_parts_mut(out, n * 3),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn overlaps_and_half_frames() {
        let mut rows = [0; 6];
        assert!(plan(&[1050, 150, 1050, 0], 30, &mut rows));
        assert_eq!(rows, [0, 32, 5, 27, 32, 0]);
    }
    #[test]
    fn invalid_input() {
        for input in [[0, 0], [u64::MAX, 0], [1000, 1]] {
            assert!(!plan(&input, 24, &mut [0; 3]));
        }
        assert!(!plan(&[1000, 0], 0, &mut [0; 3]));
    }
}

/// # Safety
/// The input contains n rows of (shot start frame, shot frames, local in ms,
/// local out ms); output has space for n rows of (in ms, out ms, original index).
/// Buffers must be aligned, live and disjoint. Empty rows are skipped by caller.
#[no_mangle]
pub unsafe extern "C" fn neko_cues_v1(
    input: *const u64,
    n: usize,
    fps: u32,
    out: *mut u64,
) -> bool {
    if input.is_null() || out.is_null() || n > 1_000_000 || !matches!(fps, 24 | 25 | 30 | 50 | 60) {
        return false;
    }
    let rows = std::slice::from_raw_parts(input, n * 4);
    let output = std::slice::from_raw_parts_mut(out, n * 3);
    let mut cues = Vec::with_capacity(n);
    for (index, row) in rows.chunks_exact(4).enumerate() {
        // Preserve the original Python rounding sequence at exact half frames.
        let offset = row[0] as f64 * 1000.0 / fps as f64;
        let frame = |ms: u64| (((offset + ms as f64) * fps as f64 / 1000.0) + 0.5).floor() as u64;
        cues.push((
            frame(row[2]),
            frame(row[3]).min(row[0].saturating_add(row[1])),
            index,
        ));
    }
    // Original index is the tie breaker, so coincident cues keep stable order.
    cues.sort_unstable();
    let ms = |f: u64| (f as f64 * 1000.0 / fps as f64 + 0.5).floor() as u64;
    for (i, row) in output.chunks_exact_mut(3).enumerate() {
        let (start, end, index) = cues[i];
        let end = cues.get(i + 1).map_or(end, |next| end.min(next.0));
        row.copy_from_slice(&[ms(start), ms(end), index as u64]);
    }
    true
}
