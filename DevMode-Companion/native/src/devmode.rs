//! Where the TV's Developer Mode state comes from (read-only).
//!
//! Paths and the luna method are the ones the add-on's SSH reader uses
//! (`tvssh.py`). Which of them exist on which webOS release is still to be
//! confirmed on devices: every reader answers "unknown" instead of failing.

use crate::json::extract_string;
use std::fs::File;
use std::io::{ErrorKind, Read};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub const TOKEN_FILE: &str = "/var/luna/preferences/devmode_enabled";
pub const SESSION_FILE: &str = "/var/luna/preferences/devSessionTime";
pub const SESSION_URI: &str = "luna://com.palmdts.devmode.service/devSessionTimeStatus";
pub const OS_INFO_FILE: &str = "/var/run/nyx/os_info.json";
pub const LUNA_SEND: &str = "luna-send-pub";
const LUNA_SEND_PRIVATE: &str = "luna-send";
const LUNA_TIMEOUT: Duration = Duration::from_secs(3);
const CACHE_TTL: Duration = Duration::from_secs(10);
const MAX_READ: u64 = 4096;
const EPOCH_SECONDS_MIN: f64 = 1_000_000_000.0;
const EPOCH_MILLIS_MIN: f64 = 1_000_000_000_000.0;

/// What the TV holds as the Developer Mode session token.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TokenState {
    Present(String),
    /// Developer Mode is off: there is no token.
    Absent,
    /// The token could not be read (or is not a token).
    Unreadable,
}

/// The state of the TV, as far as it can be read. Tests supply their own.
pub trait Source: Send + Sync {
    fn token(&self) -> TokenState;
    fn remain_hours(&self) -> Option<f64>;
    fn webos(&self) -> Option<String>;
}

/// 32 to 128 of `[0-9A-Za-z_-]`, like the add-on's `TOKEN_RE`.
pub fn valid_token(text: &str) -> bool {
    (32..=128).contains(&text.len())
        && text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// `980h:12m` -> 980.2 hours; also an expiry epoch in seconds or milliseconds.
pub fn parse_session_text(text: &str, now_epoch_s: f64) -> Option<f64> {
    let value = text.trim();
    if let Some((h, m)) = value.split_once("h:") {
        let m = m.strip_suffix('m')?;
        if h.is_empty() || h.len() > 4 || m.len() != 2 {
            return None;
        }
        let hours: u32 = h.parse().ok()?;
        let minutes: u32 = m.parse().ok()?;
        if minutes > 59 {
            return None;
        }
        return Some(f64::from(hours) + f64::from(minutes) / 60.0);
    }
    let number: f64 = value.parse::<u64>().ok()? as f64;
    let seconds = if number >= EPOCH_MILLIS_MIN {
        number / 1000.0
    } else {
        number
    };
    if seconds < EPOCH_SECONDS_MIN {
        return None;
    }
    Some(((seconds - now_epoch_s) / 3600.0).max(0.0))
}

/// The luna answer `{"remainSession":"980h:12m"}` -> hours.
pub fn parse_remain_session(json: &str, now_epoch_s: f64) -> Option<f64> {
    parse_session_text(&extract_string(json, "remainSession")?, now_epoch_s)
}

fn now_epoch() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0.0, |d| d.as_secs_f64())
}

/// Resident memory of this process, from `/proc/self/status` text.
pub fn parse_rss_kb(status: &str) -> Option<u64> {
    status
        .lines()
        .find_map(|l| l.strip_prefix("VmRSS:"))?
        .split_whitespace()
        .next()?
        .parse()
        .ok()
}

pub fn rss_kb() -> Option<u64> {
    let mut text = String::new();
    File::open("/proc/self/status")
        .ok()?
        .take(MAX_READ * 4)
        .read_to_string(&mut text)
        .ok()?;
    parse_rss_kb(&text)
}

fn read_small(path: &PathBuf) -> std::io::Result<String> {
    let mut text = String::new();
    File::open(path)?.take(MAX_READ).read_to_string(&mut text)?;
    Ok(text)
}

/// Run a command and return its stdout; None on failure or after `limit`.
fn run_with_timeout(program: &str, args: &[&str], limit: Duration) -> Option<String> {
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() {
                    return None;
                }
                let mut out = String::new();
                child
                    .stdout
                    .take()?
                    .take(MAX_READ)
                    .read_to_string(&mut out)
                    .ok()?;
                return Some(out);
            }
            Ok(None) if start.elapsed() < limit => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

/// The real TV: files under `/var/luna/preferences` and `luna-send-pub`.
pub struct FsSource {
    pub token_file: PathBuf,
    pub session_file: PathBuf,
    pub os_info_file: PathBuf,
    pub luna_send: String,
    cache: Mutex<Option<(Instant, Option<f64>)>>,
}

impl Default for FsSource {
    fn default() -> Self {
        FsSource {
            token_file: TOKEN_FILE.into(),
            session_file: SESSION_FILE.into(),
            os_info_file: OS_INFO_FILE.into(),
            luna_send: LUNA_SEND.into(),
            cache: Mutex::new(None),
        }
    }
}

impl FsSource {
    fn read_hours(&self) -> Option<f64> {
        let now = now_epoch();
        // The public bus (`luna-send-pub`) denied this call to the Developer Mode shell on webOS 11.2.0;
        // root may be allowed on the private bus (`luna-send`). Unverified on a rooted TV.
        for program in [self.luna_send.as_str(), LUNA_SEND_PRIVATE] {
            if let Some(out) =
                run_with_timeout(program, &["-n", "1", "-f", SESSION_URI, "{}"], LUNA_TIMEOUT)
            {
                if let Some(h) = parse_remain_session(&out, now) {
                    return Some(h);
                }
            }
        }
        parse_session_text(&read_small(&self.session_file).ok()?, now)
    }
}

impl Source for FsSource {
    fn token(&self) -> TokenState {
        match read_small(&self.token_file) {
            Ok(text) => {
                let token = text.trim();
                if token.is_empty() {
                    TokenState::Absent
                } else if valid_token(token) {
                    TokenState::Present(token.to_string())
                } else {
                    TokenState::Unreadable
                }
            }
            Err(e) if e.kind() == ErrorKind::NotFound => TokenState::Absent,
            Err(_) => TokenState::Unreadable,
        }
    }

    fn remain_hours(&self) -> Option<f64> {
        let mut cache = self.cache.lock().unwrap_or_else(|p| p.into_inner());
        if let Some((at, value)) = *cache {
            if at.elapsed() < CACHE_TTL {
                return value;
            }
        }
        let value = self.read_hours();
        *cache = Some((Instant::now(), value));
        value
    }

    fn webos(&self) -> Option<String> {
        extract_string(&read_small(&self.os_info_file).ok()?, "webos_release")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_tokens() {
        assert!(valid_token(&"a".repeat(32)));
        assert!(valid_token(&format!("{}-_9", "Z".repeat(40))));
        assert!(!valid_token(&"a".repeat(31)));
        assert!(!valid_token(&"a".repeat(129)));
        assert!(!valid_token(&format!("{} ", "a".repeat(40))));
    }

    #[test]
    fn parses_session_times() {
        assert_eq!(parse_session_text("980h:12m", 0.0), Some(980.2));
        assert_eq!(parse_session_text(" 5h:00m\n", 0.0), Some(5.0));
        assert_eq!(parse_session_text("5h:60m", 0.0), None);
        assert_eq!(parse_session_text("h:12m", 0.0), None);
        assert_eq!(parse_session_text("12345h:00m", 0.0), None);
        assert_eq!(parse_session_text("garbage", 0.0), None);
        assert_eq!(parse_session_text("", 0.0), None);
    }

    #[test]
    fn parses_epochs() {
        let now = 1_700_000_000.0;
        let h = parse_session_text("1700036000", now).unwrap();
        assert!((h - 10.0).abs() < 0.01);
        let h = parse_session_text("1700036000000", now).unwrap();
        assert!((h - 10.0).abs() < 0.01);
        assert_eq!(parse_session_text("1699990000", now), Some(0.0));
        assert_eq!(parse_session_text("12345", now), None);
    }

    #[test]
    fn parses_the_luna_answer() {
        assert_eq!(
            parse_remain_session("{\"remainSession\":\"980h:12m\"}", 0.0),
            Some(980.2)
        );
        assert_eq!(parse_remain_session("{\"returnValue\":false}", 0.0), None);
    }

    #[test]
    fn reads_rss() {
        let status = "Name:\tx\nVmRSS:\t    2100 kB\nThreads:\t1\n";
        assert_eq!(parse_rss_kb(status), Some(2100));
        assert_eq!(parse_rss_kb("Name:\tx\n"), None);
    }

    #[test]
    fn missing_files_mean_no_token() {
        let src = FsSource {
            token_file: "/nonexistent/devmode_enabled".into(),
            session_file: "/nonexistent/devSessionTime".into(),
            os_info_file: "/nonexistent/os_info.json".into(),
            luna_send: "/nonexistent/luna-send-pub".into(),
            ..FsSource::default()
        };
        assert_eq!(src.token(), TokenState::Absent);
        assert_eq!(src.remain_hours(), None);
        assert_eq!(src.webos(), None);
    }

    #[test]
    fn reads_a_token_file() {
        let dir = std::env::temp_dir().join(format!("dmc-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("devmode_enabled");
        let src = FsSource {
            token_file: file.clone(),
            session_file: dir.join("none"),
            os_info_file: dir.join("none"),
            luna_send: "/nonexistent/luna-send-pub".into(),
            ..FsSource::default()
        };
        std::fs::write(&file, "").unwrap();
        assert_eq!(src.token(), TokenState::Absent);
        std::fs::write(&file, "not a token!").unwrap();
        assert_eq!(src.token(), TokenState::Unreadable);
        let token = "A".repeat(40);
        std::fs::write(&file, format!("{token}\n")).unwrap();
        assert_eq!(src.token(), TokenState::Present(token));
        std::fs::write(dir.join("devSessionTime"), "7h:30m").unwrap();
        let src2 = FsSource {
            session_file: dir.join("devSessionTime"),
            ..src
        };
        assert_eq!(src2.remain_hours(), Some(7.5));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
