//! Break ASR tokens without changing their text or inventing timestamps.
//! Rows: clip-relative start/end (ms), full/trimmed width, terminal punctuation.
fn breaks(rows: &[u64], out: &mut [u8]) -> bool {
    let (mut start, mut end, mut width, mut terminal) = (0, 0, 0u64, false);
    for (i, row) in rows.chunks_exact(5).enumerate() {
        let (a, b, full, trimmed, stop) = (row[0], row[1], row[2], row[3], row[4]);
        if a >= b || trimmed > full || stop > 1 {
            return false;
        }
        let split = i == 0
            || terminal
            || a.saturating_sub(end) >= 450
            || b.saturating_sub(start) > 4500
            || width.saturating_add(full) > 56;
        out[i] = u8::from(split);
        if split {
            start = a;
            width = trimmed;
            end = b;
        } else {
            width += full;
            end = end.max(b);
        }
        terminal = stop == 1;
    }
    true
}

/// # Safety
/// rows must contain 5 * count readable aligned u64s. out must be a
/// separate writable buffer of count bytes, valid until return.
#[no_mangle]
pub unsafe extern "C" fn neko_speech_breaks_v1(
    rows: *const u64,
    count: usize,
    out: *mut u8,
) -> bool {
    if count > 100_000 || rows.is_null() || out.is_null() {
        return false;
    }
    breaks(
        std::slice::from_raw_parts(rows, count * 5),
        std::slice::from_raw_parts_mut(out, count),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn speech_boundaries() {
        let rows = [
            [0, 150, 50, 50, 0],
            [150, 250, 6, 5, 0],
            [250, 350, 2, 2, 1],
            [360, 400, 2, 2, 0],
            [850, 1000, 2, 2, 0],
            [1000, 5351, 2, 2, 0],
        ];
        let mut out = [0; 6];
        assert!(breaks(&rows.concat(), &mut out));
        assert_eq!(out, [1, 0, 1, 1, 1, 1]);
        assert!(!breaks(&[100, 99, 3, 3, 0], &mut [0]));
        // The space before a non-initial word counts toward the line width.
        let spaced = [[0, 10, 50, 50, 0], [10, 20, 5, 4, 0], [20, 30, 2, 1, 0]];
        let mut splits = [0; 3];
        assert!(breaks(&spaced.concat(), &mut splits));
        assert_eq!(splits, [1, 0, 1]);
    }
}
