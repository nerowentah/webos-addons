//! Routes and the bounded connection loop.

use crate::auth::{ct_eq, Limiter};
use crate::devmode::{rss_kb, Source, TokenState};
use crate::http::{self, Reject, Request, MAX_REQUEST};
use crate::json::{quote, Stats};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

pub const MAX_CONNECTIONS: usize = 4;
pub const REQUEST_DEADLINE: Duration = Duration::from_secs(2);
const THREAD_STACK: usize = 128 * 1024;

/// Everything a handler needs.
pub struct Ctx {
    pub secret: String,
    pub mode: &'static str,
    pub source: Box<dyn Source>,
    pub started: Instant,
    pub limiter: Mutex<Limiter>,
    pub active: AtomicUsize,
    pub token_reads: AtomicU64,
    pub last_token_read: Mutex<Option<Instant>>,
    pub last_auth: Mutex<Option<Instant>>,
}

impl Ctx {
    pub fn new(secret: String, mode: &'static str, source: Box<dyn Source>) -> Self {
        Ctx {
            secret,
            mode,
            source,
            started: Instant::now(),
            limiter: Mutex::new(Limiter::default()),
            active: AtomicUsize::new(0),
            token_reads: AtomicU64::new(0),
            last_token_read: Mutex::new(None),
            last_auth: Mutex::new(None),
        }
    }
}

/// A finished answer, before it is written to the socket.
#[derive(Debug, PartialEq, Eq)]
pub struct Response {
    pub status: u16,
    pub content_type: &'static str,
    pub body: String,
}

fn json(status: u16, body: String) -> Response {
    Response {
        status,
        content_type: "application/json",
        body,
    }
}

fn error(status: u16, code: &str) -> Response {
    json(status, format!("{{\"error\":{}}}", quote(code)))
}

fn reason(status: u16) -> &'static str {
    match status {
        200 => "OK",
        400 => "Bad Request",
        401 => "Unauthorized",
        404 => "Not Found",
        405 => "Method Not Allowed",
        429 => "Too Many Requests",
        431 => "Request Header Fields Too Large",
        _ => "Service Unavailable",
    }
}

/// The answer to one request.
pub fn respond(ctx: &Ctx, req: &Request<'_>) -> Response {
    match req.path {
        "/v1/health" => Response {
            status: 200,
            content_type: "text/plain",
            body: "ok".into(),
        },
        "/v1/stats" => json(200, stats(ctx).to_json()),
        "/v1/token" => token(ctx, req),
        "/v1/ping" => ping(ctx, req),
        _ => error(404, "not_found"),
    }
}

fn stats(ctx: &Ctx) -> Stats {
    let token = ctx.source.token();
    let remain_hours = ctx.source.remain_hours();
    let last_error = match (&token, remain_hours) {
        (TokenState::Unreadable, _) => Some("token unreadable".to_string()),
        (_, None) => Some("session time unavailable".to_string()),
        _ => None,
    };
    Stats {
        mode: ctx.mode,
        webos: ctx.source.webos(),
        devmode: match token {
            TokenState::Present(_) => Some(true),
            TokenState::Absent => Some(false),
            TokenState::Unreadable => None,
        },
        remain_hours,
        token_present: matches!(token, TokenState::Present(_)),
        uptime_s: ctx.started.elapsed().as_secs(),
        rss_kb: rss_kb(),
        token_reads: ctx.token_reads.load(Ordering::SeqCst),
        last_token_read_s: ctx
            .last_token_read
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .map(|at| at.elapsed().as_secs()),
        paired_contact_s: ctx
            .last_auth
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .map(|at| at.elapsed().as_secs()),
        last_error,
    }
}

/// Check the secret for `/v1/token` and `/v1/ping`: None when it is right, else the answer to send.
fn authenticate(ctx: &Ctx, req: &Request<'_>) -> Option<Response> {
    let now = Instant::now();
    let mut limiter = ctx.limiter.lock().unwrap_or_else(|p| p.into_inner());
    if limiter.locked(now) {
        return Some(error(429, "locked"));
    }
    let Some(given) = req.bearer else {
        return Some(error(401, "unauthorized")); // no guess was made: not counted
    };
    if !ct_eq(given.as_bytes(), ctx.secret.as_bytes()) {
        limiter.failure(now);
        return Some(error(401, "unauthorized"));
    }
    limiter.success();
    *ctx.last_auth.lock().unwrap_or_else(|p| p.into_inner()) = Some(now);
    None
}

fn ping(ctx: &Ctx, req: &Request<'_>) -> Response {
    authenticate(ctx, req).unwrap_or_else(|| json(200, "{\"ok\":true}".to_string()))
}

fn token(ctx: &Ctx, req: &Request<'_>) -> Response {
    if let Some(refused) = authenticate(ctx, req) {
        return refused;
    }
    match ctx.source.token() {
        TokenState::Present(t) => {
            ctx.token_reads.fetch_add(1, Ordering::SeqCst);
            *ctx.last_token_read
                .lock()
                .unwrap_or_else(|p| p.into_inner()) = Some(Instant::now());
            json(200, format!("{{\"token\":{}}}", quote(&t)))
        }
        TokenState::Absent => error(404, "no_token"),
        TokenState::Unreadable => error(404, "token_unavailable"),
    }
}

fn write_response(stream: &mut TcpStream, r: &Response) {
    let head = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        r.status,
        reason(r.status),
        r.content_type,
        r.body.len()
    );
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(r.body.as_bytes());
    let _ = stream.flush();
}

fn handle(ctx: &Ctx, stream: &mut TcpStream) {
    let _ = stream.set_write_timeout(Some(REQUEST_DEADLINE));
    let deadline = Instant::now() + REQUEST_DEADLINE;
    let mut buf = [0u8; MAX_REQUEST];
    let mut len = 0;
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        if left < Duration::from_millis(1) {
            return; // too slow: drop the connection
        }
        let _ = stream.set_read_timeout(Some(left));
        match stream.read(&mut buf[len..]) {
            Ok(0) | Err(_) => return,
            Ok(n) => len += n,
        }
        match http::parse(&buf[..len]) {
            Ok(Some(req)) => {
                write_response(stream, &respond(ctx, &req));
                return;
            }
            Ok(None) => continue,
            Err(r) => {
                write_response(stream, &reject(r));
                return;
            }
        }
    }
}

fn reject(r: Reject) -> Response {
    let code = match r {
        Reject::TooLarge => "too_large",
        Reject::Malformed => "bad_request",
        Reject::MethodNotAllowed => "method_not_allowed",
        Reject::BodyNotAllowed => "body_not_allowed",
    };
    error(r.status(), code)
}

/// Decrements the connection count when the handler ends, or when it never started.
struct Slot(Arc<Ctx>);

impl Drop for Slot {
    fn drop(&mut self) {
        self.0.active.fetch_sub(1, Ordering::SeqCst);
    }
}

/// Serve forever: at most `MAX_CONNECTIONS` handlers, one short-lived thread each.
pub fn serve(listener: TcpListener, ctx: Arc<Ctx>) {
    for conn in listener.incoming() {
        let Ok(mut stream) = conn else { continue };
        if ctx.active.fetch_add(1, Ordering::SeqCst) >= MAX_CONNECTIONS {
            ctx.active.fetch_sub(1, Ordering::SeqCst);
            write_response(&mut stream, &error(503, "busy"));
            continue;
        }
        let slot = Slot(Arc::clone(&ctx));
        let spawned = thread::Builder::new()
            .stack_size(THREAD_STACK)
            .spawn(move || {
                handle(&slot.0, &mut stream);
            });
        drop(spawned); // on failure the closure, and with it the slot, is already dropped
    }
}
