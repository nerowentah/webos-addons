//! Pairing secret, constant-time comparison and a global lockout.

use std::time::{Duration, Instant};

pub const SECRET_LEN: usize = 12;
/// 32 symbols without I and O, so a byte maps onto it with no bias (256 % 32 == 0).
pub const ALPHABET: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
pub const MAX_FAILURES: u32 = 5;
pub const LOCKOUT: Duration = Duration::from_secs(60);

/// A secret from `SECRET_LEN` random bytes (extra bytes are ignored).
pub fn secret_from_bytes(bytes: &[u8]) -> Option<String> {
    if bytes.len() < SECRET_LEN {
        return None;
    }
    Some(
        bytes[..SECRET_LEN]
            .iter()
            .map(|b| ALPHABET[(*b & 31) as usize] as char)
            .collect(),
    )
}

/// Whether `text` could be a secret this program made.
pub fn is_valid_secret(text: &str) -> bool {
    text.len() == SECRET_LEN && text.bytes().all(|b| ALPHABET.contains(&b))
}

/// `ABCD-EFGH-JKLM` for display.
pub fn display(secret: &str) -> String {
    secret
        .as_bytes()
        .chunks(4)
        .map(|c| String::from_utf8_lossy(c).into_owned())
        .collect::<Vec<_>>()
        .join("-")
}

/// Compare without stopping at the first difference.
pub fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    let mut diff = (a.len() ^ b.len()) as u32;
    for i in 0..a.len().max(b.len()) {
        let x = a.get(i).copied().unwrap_or(0);
        let y = b.get(i).copied().unwrap_or(0);
        diff |= u32::from(x ^ y);
    }
    diff == 0
}

/// Locks `/v1/token` for everyone after `MAX_FAILURES` wrong secrets.
#[derive(Debug, Default)]
pub struct Limiter {
    failures: u32,
    locked_until: Option<Instant>,
}

impl Limiter {
    pub fn locked(&mut self, now: Instant) -> bool {
        match self.locked_until {
            Some(until) if now < until => true,
            Some(_) => {
                self.locked_until = None;
                self.failures = 0;
                false
            }
            None => false,
        }
    }

    pub fn failure(&mut self, now: Instant) {
        self.failures += 1;
        if self.failures >= MAX_FAILURES {
            self.locked_until = Some(now + LOCKOUT);
        }
    }

    pub fn success(&mut self) {
        self.failures = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secret_uses_the_alphabet() {
        let s = secret_from_bytes(&[0, 1, 2, 3, 255, 254, 33, 64, 9, 10, 11, 12, 99]).unwrap();
        assert_eq!(s.len(), SECRET_LEN);
        assert!(is_valid_secret(&s));
        assert_eq!(secret_from_bytes(&[1, 2, 3]), None);
    }

    #[test]
    fn validates_secrets() {
        assert!(is_valid_secret("ABCDEFGHJKLM"));
        assert!(!is_valid_secret("ABCDEFGHJKL"));
        assert!(!is_valid_secret("ABCDEFGHJKLO")); // O is not in the alphabet
        assert!(!is_valid_secret("abcdefghjklm"));
    }

    #[test]
    fn formats_in_groups() {
        assert_eq!(display("ABCDEFGHJKLM"), "ABCD-EFGH-JKLM");
    }

    #[test]
    fn compares_in_full() {
        assert!(ct_eq(b"abc", b"abc"));
        assert!(!ct_eq(b"abc", b"abd"));
        assert!(!ct_eq(b"abc", b"abcd"));
        assert!(!ct_eq(b"", b"a"));
        assert!(ct_eq(b"", b""));
    }

    #[test]
    fn locks_after_five_failures_then_releases() {
        let mut l = Limiter::default();
        let t0 = Instant::now();
        for _ in 0..4 {
            l.failure(t0);
        }
        assert!(!l.locked(t0));
        l.failure(t0);
        assert!(l.locked(t0));
        assert!(l.locked(t0 + Duration::from_secs(59)));
        assert!(!l.locked(t0 + Duration::from_secs(61)));
        l.failure(t0 + Duration::from_secs(62));
        assert!(!l.locked(t0 + Duration::from_secs(62)));
    }

    #[test]
    fn success_resets_the_count() {
        let mut l = Limiter::default();
        let t0 = Instant::now();
        for _ in 0..4 {
            l.failure(t0);
        }
        l.success();
        l.failure(t0);
        assert!(!l.locked(t0));
    }
}
