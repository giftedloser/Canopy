//! Text matching and sorting that follow Windows, so lists answered from
//! memory come out the way AD and PowerShell gave them.

use std::ptr::null;

use windows_sys::Win32::Globalization::{
    FoldStringW, LCMapStringEx, LCMAP_SORTKEY, MAP_COMPOSITE, NORM_IGNORECASE,
};

/// Lower case and without accents, the way AD compares text: `José` and
/// `jose` fold to the same thing.
pub fn fold(text: &str) -> String {
    if text.is_ascii() {
        return text.to_ascii_lowercase();
    }
    let source: Vec<u16> = text.to_lowercase().encode_utf16().collect();
    let mut target = vec![0u16; source.len() * 4];
    let length = unsafe {
        FoldStringW(
            MAP_COMPOSITE,
            source.as_ptr(),
            source.len() as i32,
            target.as_mut_ptr(),
            target.len() as i32,
        )
    };
    let split = if length > 0 {
        &target[..length as usize]
    } else {
        &source[..]
    };
    String::from_utf16_lossy(split)
        .chars()
        .filter(|c| !('\u{300}'..='\u{36f}').contains(c))
        .collect()
}

/// Bytes that sort the way Windows sorts the text, ignoring case.
pub fn sort_key(text: &str) -> Vec<u8> {
    let source: Vec<u16> = text.encode_utf16().collect();
    if source.is_empty() {
        return Vec::new();
    }
    let flags = LCMAP_SORTKEY | NORM_IGNORECASE;
    let map = |target: *mut u16, size: i32| unsafe {
        LCMapStringEx(
            null(),
            flags,
            source.as_ptr(),
            source.len() as i32,
            target,
            size,
            null(),
            null(),
            0,
        )
    };
    // With LCMAP_SORTKEY both sizes are counted in bytes.
    let size = map(std::ptr::null_mut(), 0);
    if size <= 0 {
        return fold(text).into_bytes();
    }
    let mut key = vec![0u8; size as usize];
    if map(key.as_mut_ptr().cast(), size) <= 0 {
        return fold(text).into_bytes();
    }
    key
}

/// True when `text` holds `term`. A `*` in the term stands for anything, as
/// it does in an AD search. Both must be folded.
pub fn holds(text: &str, term: &str) -> bool {
    let mut rest = text;
    for part in term.split('*').filter(|part| !part.is_empty()) {
        match rest.find(part) {
            Some(at) => rest = &rest[at + part.len()..],
            None => return false,
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folding_ignores_case_and_accents() {
        assert_eq!(fold("JOSÉ Núñez"), "jose nunez");
        assert_eq!(fold("O'Neil"), "o'neil");
        assert_eq!(fold("東京"), "東京");
    }

    #[test]
    fn stars_stand_for_anything() {
        assert!(holds("front desk laptop", "desk"));
        assert!(holds("front desk laptop", "front*laptop"));
        assert!(!holds("front desk laptop", "laptop*front"));
        assert!(holds("anything", "*"));
    }

    #[test]
    fn sorting_ignores_case_and_puts_accents_by_their_letter() {
        let mut names = vec!["zoe", "Émile", "adam", "Eve", "emil", ""];
        names.sort_by_cached_key(|n| sort_key(n));
        assert_eq!(names, ["", "adam", "emil", "Émile", "Eve", "zoe"]);
    }
}
