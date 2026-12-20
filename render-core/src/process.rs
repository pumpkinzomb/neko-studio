//! Run a single encoder/probe in the renderer's cancellation group.
//! No shell, inherited input, unbounded capture buffers or detached children.
use std::ffi::OsStr;
use std::io;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::io::BorrowedFd;
use std::os::unix::process::ExitStatusExt;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

fn run(
    args: &[u8],
    stdout: BorrowedFd<'_>,
    stderr: BorrowedFd<'_>,
    timeout: Duration,
) -> io::Result<i32> {
    let mut args = args.split(|b| *b == 0).map(OsStr::from_bytes);
    let mut child = Command::new(args.next().unwrap_or_default())
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::from(stdout.try_clone_to_owned()?))
        .stderr(Stdio::from(stderr.try_clone_to_owned()?))
        .spawn()?;
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                return Ok(status
                    .code()
                    .unwrap_or_else(|| -status.signal().unwrap_or(1)))
            }
            Ok(None) if start.elapsed() < timeout => {
                let delay = if start.elapsed() < Duration::from_secs(1) {
                    3
                } else {
                    20
                };
                std::thread::sleep(
                    Duration::from_millis(delay).min(timeout.saturating_sub(start.elapsed())),
                );
            }
            result => {
                let _ = child.kill();
                child.wait()?;
                result?;
                return Ok(-1000);
            }
        }
    }
}

/// # Safety
/// Caller keeps the NUL-separated argument bytes and both output descriptors
/// alive until return. -1000 is timeout, -1001 is a process-management error.
#[no_mangle]
pub unsafe extern "C" fn neko_exec_v1(
    data: *const u8,
    len: usize,
    stdout: i32,
    stderr: i32,
    ms: u64,
) -> i32 {
    if data.is_null() || len == 0 || len > isize::MAX as usize || stdout < 0 || stderr < 0 {
        return -1001;
    }
    let args = std::slice::from_raw_parts(data, len);
    run(
        args,
        BorrowedFd::borrow_raw(stdout),
        BorrowedFd::borrow_raw(stderr),
        Duration::from_millis(ms),
    )
    .unwrap_or(-1001)
}
