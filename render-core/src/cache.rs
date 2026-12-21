//! Keep a deterministic most-recently-used prefix within the device budget.
//! File names, links, digest verification and deletion remain host-controlled.
fn select(rows: &[u64], limit: u64, keep: &mut [u8]) {
    // The host supplies entries in ascending filename order for mtime/size ties.
    let mut order: Vec<_> = (0..keep.len()).collect();
    order.sort_unstable_by_key(|&i| (rows[2 * i], rows[2 * i + 1], i));
    let mut remaining = limit;
    keep.fill(0);
    for i in order.into_iter().rev() {
        let size = rows[2 * i + 1];
        if size > remaining {
            break;
        }
        remaining -= size;
        keep[i] = 1;
    }
}

/// # Safety
/// Input is 2*n readable aligned u64 values (mtime ns, size bytes).
/// Output is n writable bytes disjoint from the input.
#[no_mangle]
pub unsafe extern "C" fn neko_cache_v1(
    rows: *const u64,
    n: usize,
    limit: u64,
    out: *mut u8,
) -> bool {
    if rows.is_null() || out.is_null() || !(1..=65536).contains(&n) {
        return false;
    }
    select(
        std::slice::from_raw_parts(rows, n * 2),
        limit,
        std::slice::from_raw_parts_mut(out, n),
    );
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tied_entries_and_overflow() {
        let mut keep = [0; 3];
        select(&[1, 1, 2, 10, 2, 10], 11, &mut keep);
        assert_eq!(keep, [0, 0, 1]);
        select(&[2, 1, 1, u64::MAX, 3, 1], u64::MAX, &mut keep);
        assert_eq!(keep, [1, 0, 1]);
    }
}
