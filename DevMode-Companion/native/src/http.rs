//! A deliberately tiny HTTP/1.1 request parser: GET only, bounded, no body.

/// Largest request line plus headers accepted, in bytes.
pub const MAX_REQUEST: usize = 4096;

/// A parsed request, borrowing from the receive buffer.
#[derive(Debug, PartialEq, Eq)]
pub struct Request<'a> {
    pub path: &'a str,
    /// The text after `Bearer ` in the `Authorization` header.
    pub bearer: Option<&'a str>,
}

/// Why a request is refused, with the status to answer.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Reject {
    TooLarge,
    Malformed,
    MethodNotAllowed,
    BodyNotAllowed,
}

impl Reject {
    pub fn status(self) -> u16 {
        match self {
            Reject::TooLarge => 431,
            Reject::Malformed | Reject::BodyNotAllowed => 400,
            Reject::MethodNotAllowed => 405,
        }
    }
}

fn find_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n")
}

/// Parse the head of a request.
///
/// `Ok(None)` means the head is not complete yet: read more. `buf` is
/// everything received so far.
pub fn parse(buf: &[u8]) -> Result<Option<Request<'_>>, Reject> {
    let Some(end) = find_end(buf) else {
        return if buf.len() >= MAX_REQUEST {
            Err(Reject::TooLarge)
        } else {
            Ok(None)
        };
    };
    if end + 4 > MAX_REQUEST {
        return Err(Reject::TooLarge);
    }
    let head = std::str::from_utf8(&buf[..end]).map_err(|_| Reject::Malformed)?;
    let mut lines = head.split("\r\n");
    let first = lines.next().ok_or(Reject::Malformed)?;
    let mut parts = first.split(' ');
    let (Some(method), Some(target), Some(version), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return Err(Reject::Malformed);
    };
    if !version.starts_with("HTTP/1.") || !target.starts_with('/') {
        return Err(Reject::Malformed);
    }
    if method != "GET" {
        return Err(Reject::MethodNotAllowed);
    }
    let path = target.split('?').next().unwrap_or(target);

    let mut bearer = None;
    let mut seen_auth = false;
    for line in lines {
        let (name, value) = line.split_once(':').ok_or(Reject::Malformed)?;
        let value = value.trim();
        if name.eq_ignore_ascii_case("authorization") {
            if seen_auth {
                return Err(Reject::Malformed);
            }
            seen_auth = true;
            bearer = value.strip_prefix("Bearer ").map(str::trim);
        } else if name.eq_ignore_ascii_case("transfer-encoding")
            || (name.eq_ignore_ascii_case("content-length") && value != "0")
        {
            return Err(Reject::BodyNotAllowed);
        }
    }
    Ok(Some(Request { path, bearer }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_a_plain_get() {
        let r = parse(b"GET /v1/stats HTTP/1.1\r\nHost: tv\r\n\r\n")
            .unwrap()
            .unwrap();
        assert_eq!(
            r,
            Request {
                path: "/v1/stats",
                bearer: None
            }
        );
    }

    #[test]
    fn reads_the_bearer_and_drops_the_query() {
        let r = parse(b"GET /v1/token?x=1 HTTP/1.1\r\nauthorization: Bearer ABC\r\n\r\n")
            .unwrap()
            .unwrap();
        assert_eq!(r.path, "/v1/token");
        assert_eq!(r.bearer, Some("ABC"));
    }

    #[test]
    fn waits_for_the_rest() {
        assert_eq!(parse(b"GET /v1/stats HTTP/1.1\r\nHo"), Ok(None));
    }

    #[test]
    fn refuses_other_methods() {
        assert_eq!(
            parse(b"POST /v1/stats HTTP/1.1\r\n\r\n"),
            Err(Reject::MethodNotAllowed)
        );
    }

    #[test]
    fn refuses_a_body() {
        assert_eq!(
            parse(b"GET / HTTP/1.1\r\nContent-Length: 5\r\n\r\n"),
            Err(Reject::BodyNotAllowed)
        );
        assert_eq!(
            parse(b"GET / HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n"),
            Err(Reject::BodyNotAllowed)
        );
        assert!(parse(b"GET / HTTP/1.1\r\nContent-Length: 0\r\n\r\n")
            .unwrap()
            .is_some());
    }

    #[test]
    fn refuses_oversized_heads() {
        let mut big = b"GET / HTTP/1.1\r\nX: ".to_vec();
        big.resize(MAX_REQUEST, b'a');
        assert_eq!(parse(&big), Err(Reject::TooLarge));
        big.extend_from_slice(b"\r\n\r\n");
        assert_eq!(parse(&big), Err(Reject::TooLarge));
    }

    #[test]
    fn refuses_garbage() {
        assert_eq!(parse(b"hello\r\n\r\n"), Err(Reject::Malformed));
        assert_eq!(
            parse(b"GET /a HTTP/1.1 extra\r\n\r\n"),
            Err(Reject::Malformed)
        );
        assert_eq!(parse(b"GET a HTTP/1.1\r\n\r\n"), Err(Reject::Malformed));
        assert_eq!(
            parse(b"GET / HTTP/1.1\r\nnocolon\r\n\r\n"),
            Err(Reject::Malformed)
        );
        assert_eq!(
            parse(b"GET / HTTP/1.1\r\n\xff: x\r\n\r\n"),
            Err(Reject::Malformed)
        );
    }

    #[test]
    fn refuses_two_authorization_headers() {
        assert_eq!(
            parse(b"GET / HTTP/1.1\r\nAuthorization: Bearer A\r\nAuthorization: Bearer B\r\n\r\n"),
            Err(Reject::Malformed)
        );
    }
}
