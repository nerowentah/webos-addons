use devmode_companion::devmode::{Source, TokenState};
use devmode_companion::server::{serve, Ctx};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::Arc;
use std::time::Duration;

const SECRET: &str = "ABCDEFGHJKLM";

struct Fake(TokenState);

impl Source for Fake {
    fn token(&self) -> TokenState {
        self.0.clone()
    }
    fn remain_hours(&self) -> Option<f64> {
        Some(980.2)
    }
    fn webos(&self) -> Option<String> {
        Some("6.1.0".into())
    }
}

fn start(state: TokenState) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap().to_string();
    let ctx = Arc::new(Ctx::new(SECRET.into(), "native", Box::new(Fake(state))));
    std::thread::spawn(move || serve(listener, ctx));
    addr
}

fn raw(addr: &str, request: &[u8]) -> String {
    let mut s = TcpStream::connect(addr).unwrap();
    s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    s.write_all(request).unwrap();
    let mut out = String::new();
    let _ = s.read_to_string(&mut out);
    out
}

fn get(addr: &str, path: &str, bearer: Option<&str>) -> String {
    let auth = bearer.map_or(String::new(), |b| format!("Authorization: Bearer {b}\r\n"));
    raw(
        addr,
        format!("GET {path} HTTP/1.1\r\nHost: tv\r\n{auth}\r\n").as_bytes(),
    )
}

fn token() -> String {
    "T".repeat(40)
}

#[test]
fn health_and_stats_need_no_secret() {
    let addr = start(TokenState::Present(token()));
    assert!(get(&addr, "/v1/health", None).starts_with("HTTP/1.1 200 OK"));
    let stats = get(&addr, "/v1/stats", None);
    assert!(stats.contains("\"mode\":\"native\""));
    assert!(stats.contains("\"remain_hours\":980.2"));
    assert!(stats.contains("\"token_present\":true"));
    assert!(
        !stats.contains(&token()),
        "stats must never carry the token"
    );
}

#[test]
fn token_needs_the_secret() {
    let addr = start(TokenState::Present(token()));
    assert!(get(&addr, "/v1/token", None).starts_with("HTTP/1.1 401"));
    assert!(get(&addr, "/v1/token", Some("WRONG")).starts_with("HTTP/1.1 401"));
    let ok = get(&addr, "/v1/token", Some(SECRET));
    assert!(ok.starts_with("HTTP/1.1 200"));
    assert!(ok.ends_with(&format!("{{\"token\":\"{}\"}}", token())));
}

#[test]
fn token_states_map_to_404s() {
    let off = start(TokenState::Absent);
    assert!(get(&off, "/v1/token", Some(SECRET)).contains("\"error\":\"no_token\""));
    let blind = start(TokenState::Unreadable);
    assert!(get(&blind, "/v1/token", Some(SECRET)).contains("\"error\":\"token_unavailable\""));
    let stats = get(&blind, "/v1/stats", None);
    assert!(stats.contains("\"devmode\":null"));
    assert!(stats.contains("\"token_present\":false"));
}

#[test]
fn five_wrong_secrets_lock_the_endpoint() {
    let addr = start(TokenState::Present(token()));
    for _ in 0..5 {
        assert!(get(&addr, "/v1/token", Some("WRONG")).starts_with("HTTP/1.1 401"));
    }
    assert!(get(&addr, "/v1/token", Some(SECRET)).starts_with("HTTP/1.1 429"));
    assert!(get(&addr, "/v1/health", None).starts_with("HTTP/1.1 200"));
}

#[test]
fn refuses_methods_bodies_and_big_requests() {
    let addr = start(TokenState::Absent);
    assert!(raw(&addr, b"POST /v1/stats HTTP/1.1\r\n\r\n").starts_with("HTTP/1.1 405"));
    assert!(raw(
        &addr,
        b"GET /v1/stats HTTP/1.1\r\nContent-Length: 4\r\n\r\nabcd"
    )
    .starts_with("HTTP/1.1 400"));
    let mut big = b"GET /v1/stats HTTP/1.1\r\nX-Pad: ".to_vec();
    big.extend(std::iter::repeat(b'a').take(6000));
    big.extend_from_slice(b"\r\n\r\n");
    assert!(raw(&addr, &big).starts_with("HTTP/1.1 431"));
    assert!(get(&addr, "/nope", None).starts_with("HTTP/1.1 404"));
}

#[test]
fn a_silent_client_is_dropped_and_does_not_block_others() {
    let addr = start(TokenState::Absent);
    let _idle = TcpStream::connect(&addr).unwrap(); // sends nothing
    assert!(get(&addr, "/v1/health", None).starts_with("HTTP/1.1 200"));
    let mut idle = TcpStream::connect(&addr).unwrap();
    idle.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    let mut rest = Vec::new();
    let _ = idle.read_to_end(&mut rest); // the server closes it after its 2 s deadline
    assert!(rest.is_empty());
}

#[test]
fn the_fifth_connection_gets_503() {
    let addr = start(TokenState::Absent);
    let held: Vec<TcpStream> = (0..4).map(|_| TcpStream::connect(&addr).unwrap()).collect();
    std::thread::sleep(Duration::from_millis(300));
    assert!(get(&addr, "/v1/health", None).starts_with("HTTP/1.1 503"));
    drop(held);
}

#[test]
fn stats_count_token_reads() {
    let addr = start(TokenState::Present(token()));
    assert!(get(&addr, "/v1/stats", None).contains("\"token_reads\":0,\"last_token_read_s\":null"));
    get(&addr, "/v1/token", Some("WRONG"));
    assert!(get(&addr, "/v1/token", Some(SECRET)).starts_with("HTTP/1.1 200"));
    let stats = get(&addr, "/v1/stats", None);
    assert!(
        stats.contains("\"token_reads\":1,\"last_token_read_s\":0"),
        "{stats}"
    );
}

#[test]
fn ping_needs_the_secret_and_marks_the_contact() {
    let addr = start(TokenState::Present(token()));
    assert!(get(&addr, "/v1/stats", None).contains("\"paired_contact_s\":null"));
    assert!(get(&addr, "/v1/ping", Some("WRONG")).starts_with("HTTP/1.1 401"));
    assert!(get(&addr, "/v1/stats", None).contains("\"paired_contact_s\":null"));
    let ok = get(&addr, "/v1/ping", Some(SECRET));
    assert!(
        ok.starts_with("HTTP/1.1 200") && ok.ends_with("{\"ok\":true}"),
        "{ok}"
    );
    let stats = get(&addr, "/v1/stats", None);
    assert!(stats.contains("\"paired_contact_s\":0"), "{stats}");
    assert!(
        stats.contains("\"token_reads\":0"),
        "ping reads no token: {stats}"
    );
}
