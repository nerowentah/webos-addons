//! Just enough JSON: write the stats object, pull one string out of a luna answer.

/// A JSON string literal, escaped.
pub fn quote(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 2);
    out.push('"');
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn opt_str(v: &Option<String>) -> String {
    v.as_deref().map_or_else(|| "null".to_string(), quote)
}

/// What `GET /v1/stats` reports.
#[derive(Debug, Clone, PartialEq)]
pub struct Stats {
    pub mode: &'static str,
    pub webos: Option<String>,
    pub devmode: Option<bool>,
    pub remain_hours: Option<f64>,
    pub token_present: bool,
    pub uptime_s: u64,
    pub rss_kb: Option<u64>,
    pub token_reads: u64,
    pub last_token_read_s: Option<u64>,
    pub paired_contact_s: Option<u64>,
    pub last_error: Option<String>,
}

impl Stats {
    pub fn to_json(&self) -> String {
        let devmode = self.devmode.map_or("null".to_string(), |b| b.to_string());
        let hours = match self.remain_hours {
            Some(h) if h.is_finite() => format!("{h:.1}"),
            _ => "null".to_string(),
        };
        let rss = self.rss_kb.map_or("null".to_string(), |n| n.to_string());
        format!(
            "{{\"v\":1,\"mode\":{},\"webos\":{},\"devmode\":{},\"remain_hours\":{},\"token_present\":{},\"uptime_s\":{},\"rss_kb\":{},\"token_reads\":{},\"last_token_read_s\":{},\"paired_contact_s\":{},\"last_error\":{}}}",
            quote(self.mode),
            opt_str(&self.webos),
            devmode,
            hours,
            self.token_present,
            self.uptime_s,
            rss,
            self.token_reads,
            self.last_token_read_s.map_or("null".to_string(), |n| n.to_string()),
            self.paired_contact_s.map_or("null".to_string(), |n| n.to_string()),
            opt_str(&self.last_error),
        )
    }
}

/// The value of the string field `key` in a flat JSON object, or None.
///
/// Not a JSON parser: it refuses values with escapes, which none of the TV's
/// answers use.
pub fn extract_string(json: &str, key: &str) -> Option<String> {
    let needle = format!("\"{key}\"");
    let after = &json[json.find(&needle)? + needle.len()..];
    let after = after.trim_start().strip_prefix(':')?.trim_start();
    let rest = after.strip_prefix('"')?;
    let end = rest.find('"')?;
    let value = &rest[..end];
    if value.contains('\\') {
        return None;
    }
    Some(value.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quotes_specials() {
        assert_eq!(quote("a\"b\\c\n\u{1}"), "\"a\\\"b\\\\c\\n\\u0001\"");
    }

    #[test]
    fn writes_stats() {
        let s = Stats {
            mode: "native",
            webos: Some("6.1".into()),
            devmode: Some(true),
            remain_hours: Some(980.2),
            token_present: true,
            uptime_s: 5,
            rss_kb: Some(2100),
            token_reads: 3,
            last_token_read_s: Some(7),
            paired_contact_s: Some(12),
            last_error: None,
        };
        assert_eq!(
            s.to_json(),
            "{\"v\":1,\"mode\":\"native\",\"webos\":\"6.1\",\"devmode\":true,\"remain_hours\":980.2,\"token_present\":true,\"uptime_s\":5,\"rss_kb\":2100,\"token_reads\":3,\"last_token_read_s\":7,\"paired_contact_s\":12,\"last_error\":null}"
        );
    }

    #[test]
    fn writes_nulls() {
        let s = Stats {
            mode: "js",
            webos: None,
            devmode: None,
            remain_hours: Some(f64::NAN),
            token_present: false,
            uptime_s: 0,
            rss_kb: None,
            token_reads: 0,
            last_token_read_s: None,
            paired_contact_s: None,
            last_error: Some("x\"y".into()),
        };
        let j = s.to_json();
        assert!(j.contains("\"webos\":null"));
        assert!(j.contains("\"devmode\":null"));
        assert!(j.contains("\"remain_hours\":null"));
        assert!(j.contains("\"rss_kb\":null"));
        assert!(j.contains("\"last_error\":\"x\\\"y\""));
    }

    #[test]
    fn extracts_a_string() {
        let j = "{\"returnValue\":true, \"remainSession\" : \"980h:12m\"}";
        assert_eq!(
            extract_string(j, "remainSession").as_deref(),
            Some("980h:12m")
        );
        assert_eq!(extract_string(j, "missing"), None);
        assert_eq!(extract_string("{\"a\":\"x\\\"y\"}", "a"), None);
        assert_eq!(extract_string("{\"a\":5}", "a"), None);
    }
}
