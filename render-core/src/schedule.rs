//! Exact frame windows and bounded encoder batches. Indices are half-open.
use std::slice;

/// # Safety
/// Caller owns non-overlapping arrays of 3*n input and n+2 output u32s.
/// Each input row is [frame count, transition flag, first equivalent shot].
/// Output is [begin, end, ...one-based batch ids]; zero skips a row.
#[no_mangle]
pub unsafe extern "C" fn neko_schedule_v1(
    rows: *const u32,
    n: usize,
    fps: u32,
    batch: u32,
    first: u32,
    stop: u32,
    out: *mut u32,
) -> bool {
    if rows.is_null()
        || out.is_null()
        || !(1..=5000).contains(&n)
        || !matches!(fps, 24 | 25 | 30 | 50 | 60)
        || batch > 1
    {
        return false;
    }
    let rows = slice::from_raw_parts(rows, n * 3);
    let out = slice::from_raw_parts_mut(out, n + 2);
    out.fill(0);
    let mut cursor = 0u64;
    let mut count = 0;
    let mut group = 0;
    let mut begin = n;
    let mut end = 0;
    for (i, row) in rows.chunks_exact(3).enumerate() {
        let frames = u64::from(row[0]);
        let src = row[2] as usize;
        if frames == 0
            || row[1] > 1
            || src > i
            || (src != i && (row[1] != 0 || rows[3 * src + 1] != 0 || rows[3 * src + 2] != row[2]))
        {
            return false;
        }
        let start = cursor;
        cursor += frames;
        if stop != 0 {
            // Pruning is only valid for contiguous independent cuts.
            if row[1] != 0 || src != i || first >= stop {
                return false;
            }
            if cursor <= u64::from(first) || start >= u64::from(stop) {
                continue;
            }
        } else if first != 0 {
            return false;
        }
        begin = begin.min(i);
        end = i + 1;
        if src != i {
            continue;
        }
        let short = batch == 1 && row[1] == 0 && frames * 3 <= u64::from(fps);
        if !short || count == 0 || count == 4 {
            group += 1;
            count = 0;
        }
        out[2 + i] = group;
        count = if short { count + 1 } else { 0 };
    }
    if begin >= end || u64::from(stop) > cursor {
        return false;
    }
    out[0] = begin as u32;
    out[1] = end as u32;
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    fn run(rows: &[u32], first: u32, stop: u32) -> Option<Vec<u32>> {
        let n = rows.len() / 3;
        let mut out = vec![0; n + 2];
        unsafe { neko_schedule_v1(rows.as_ptr(), n, 24, 1, first, stop, out.as_mut_ptr()) }
            .then_some(out)
    }
    #[test]
    fn boundaries_and_skip() {
        let rows = [6, 0, 0, 6, 0, 1, 6, 0, 2];
        assert_eq!(run(&rows, 6, 12).unwrap(), [1, 2, 0, 1, 0]);
        assert!(run(&rows, 3, 19).is_none());
        assert!(run(&[6, 1, 0], 0, 6).is_none());
        assert!(run(&[6, 0, 1], 0, 0).is_none());
    }
    #[test]
    fn full_plan() {
        let rows: Vec<_> = (0..5000).flat_map(|i| [8, 0, i]).collect();
        let out = run(&rows, 0, 0).unwrap();
        assert_eq!(out[5001], 1250);
    }
}
