//! Optional native Blood 0.0.23 engine kernel (`libdungeon_kernel.a`) linker.
//!
//! Automatically enables `#[cfg(has_blood_kernel)]` when a target-matching
//! `libdungeon_kernel.a` is present in `DUNGEON_BLOOD_KERNEL_DIR` (or
//! `DUNGEON_KERNEL_LIB_DIR`), `../dungeon-blood-kernel/dist`, or
//! `../../dungeon-blood-kernel/dist`. When absent or built for a different
//! target OS/architecture (e.g. GitHub Actions cross-compilation with
//! `cargo zigbuild`), cleanly falls back to the bit-exact Rust implementation
//! with zero warnings or build errors.

use std::env;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

fn main() {
    println!("cargo:rustc-check-cfg=cfg(has_blood_kernel)");
    println!("cargo:rerun-if-env-changed=DUNGEON_BLOOD_KERNEL_DIR");
    println!("cargo:rerun-if-env-changed=DUNGEON_KERNEL_LIB_DIR");

    let target_os = env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    let target_arch = env::var("CARGO_CFG_TARGET_ARCH").unwrap_or_default();

    // Explicit opt-out (`0`, `off`, `false`, `none`) forces the Rust fallback.
    let explicit = env::var("DUNGEON_BLOOD_KERNEL_DIR")
        .ok()
        .or_else(|| env::var("DUNGEON_KERNEL_LIB_DIR").ok());
    if let Some(ref val) = explicit {
        let lower = val.trim().to_ascii_lowercase();
        if matches!(lower.as_str(), "0" | "off" | "false" | "none") {
            return;
        }
    }

    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap_or_else(|_| ".".into()));
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(dir) = explicit {
        let trimmed = dir.trim();
        if !trimmed.is_empty() {
            candidates.push(PathBuf::from(trimmed));
        }
    }
    candidates.push(manifest_dir.join("../dungeon-blood-kernel/dist"));
    candidates.push(manifest_dir.join("../../dungeon-blood-kernel/dist"));

    for dir in candidates {
        let archive = dir.join("libdungeon_kernel.a");
        if !archive.is_file() {
            continue;
        }
        if archive_matches_target(&archive, &target_os, &target_arch) {
            let link_dir = dir.canonicalize().unwrap_or(dir);
            println!("cargo:rustc-cfg=has_blood_kernel");
            println!("cargo:rustc-link-search=native={}", link_dir.display());
            println!("cargo:rustc-link-lib=static=dungeon_kernel");
            if target_os == "linux" {
                println!("cargo:rustc-link-lib=m");
            }
            println!("cargo:rerun-if-changed={}", archive.display());
            return;
        }
    }
}

/// Inspect the first real object member inside a static `.a` archive and check
/// that its object format (ELF vs Mach-O) and CPU architecture match the Cargo
/// target. Fails closed (`false`) on any unknown, truncated, or mismatched file.
fn archive_matches_target(path: &Path, target_os: &str, target_arch: &str) -> bool {
    let mut file = match File::open(path) {
        Ok(f) => f,
        Err(_) => return false,
    };
    let mut magic = [0u8; 8];
    if file.read_exact(&mut magic).is_err() || &magic != b"!<arch>\n" {
        return false;
    }

    // Scan up to 16 archive members (skipping symbol/string tables) to locate
    // the first compiled `.o` member and inspect its binary header.
    let mut hdr = [0u8; 60];
    for _ in 0..16 {
        if file.read_exact(&mut hdr).is_err() {
            return false;
        }
        if &hdr[58..60] != b"`\n" {
            return false;
        }
        let name = &hdr[0..16];
        let size_str = match std::str::from_utf8(&hdr[48..58]) {
            Ok(s) => s.trim(),
            Err(_) => return false,
        };
        let size: u64 = match size_str.parse() {
            Ok(v) => v,
            Err(_) => return false,
        };
        let payload_start = match file.stream_position() {
            Ok(pos) => pos,
            Err(_) => return false,
        };
        let next_member = payload_start + size + (size & 1);

        // Skip GNU symbol/string tables (`/ `, `//`, `/SYM64/`) and BSD `__.SYMDEF`,
        // but do NOT skip GNU long-filename object members like `/0`, `/32`, etc.!
        if name.starts_with(b"/ ")
            || name.starts_with(b"//")
            || name.starts_with(b"/SYM64/")
            || name.starts_with(b"__.SYMDEF")
        {
            if file.seek(SeekFrom::Start(next_member)).is_err() {
                return false;
            }
            continue;
        }

        // Handle BSD extended filenames (`#1/<len>`) where the filename bytes
        // sit at the start of the member payload.
        let mut obj_offset = 0u64;
        if name.starts_with(b"#1/") {
            let len_str = match std::str::from_utf8(&name[3..16]) {
                Ok(s) => s.trim(),
                Err(_) => return false,
            };
            let ext_len: u64 = match len_str.parse() {
                Ok(v) if v <= size => v,
                _ => return false,
            };
            let mut ext_name = vec![0u8; ext_len as usize];
            if file.read_exact(&mut ext_name).is_err() {
                return false;
            }
            if ext_name.starts_with(b"__.SYMDEF") {
                if file.seek(SeekFrom::Start(next_member)).is_err() {
                    return false;
                }
                continue;
            }
            obj_offset = ext_len;
        }

        let remaining = size.saturating_sub(obj_offset);
        if remaining >= 20 {
            let mut obj_hdr = [0u8; 20];
            if file.read_exact(&mut obj_hdr).is_ok() {
                if let Some((os, arch)) = detect_object_target(&obj_hdr) {
                    return os == target_os && arch == target_arch;
                }
            }
        }

        if file.seek(SeekFrom::Start(next_member)).is_err() {
            return false;
        }
    }
    false
}

fn detect_object_target(obj: &[u8; 20]) -> Option<(&'static str, &'static str)> {
    // 64-bit little-endian ELF (Linux)
    if &obj[0..4] == b"\x7fELF" && obj[4] == 2 && obj[5] == 1 {
        let e_machine = u16::from_le_bytes([obj[18], obj[19]]);
        return match e_machine {
            62 => Some(("linux", "x86_64")),
            183 => Some(("linux", "aarch64")),
            _ => None,
        };
    }
    // 64-bit little-endian Mach-O (macOS)
    if obj[0..4] == [0xcf, 0xfa, 0xed, 0xfe] {
        let cputype = u32::from_le_bytes([obj[4], obj[5], obj[6], obj[7]]);
        return match cputype {
            0x0100_000c => Some(("macos", "aarch64")),
            0x0100_0007 => Some(("macos", "x86_64")),
            _ => None,
        };
    }
    None
}
