//! LAN endpoint that reports the Developer Mode session of an LG webOS TV.
//!
//! Standard library only, no `unsafe`, and every buffer is bounded: see
//! `PROTOCOL.md` for the wire format and limits.

#![forbid(unsafe_code)]

pub mod auth;
pub mod devmode;
pub mod http;
pub mod json;
pub mod server;
