'use strict';
// The HTTP shell around core.respond: GET only (POST for /v1/refresh), no body, small heads, at most
// 4 connections, 2 s per request (PROTOCOL.md, "Limits").

const http = require('http');
const core = require('./core');

const MAX_HEAD = 4096;
const MAX_CONNECTIONS = 4;
const DEADLINE_MS = 2000;

function headSize(req) {
  let n = req.method.length + req.url.length + 12;
  for (let i = 0; i < req.rawHeaders.length; i++)
    n += req.rawHeaders[i].length + 2;
  return n;
}

function bearerOf(req) {
  const header = req.headers.authorization;
  if (typeof header !== 'string' || header.indexOf('Bearer ') !== 0)
    return null;
  return header.slice(7).trim();
}

function authorizationCount(req) {
  let n = 0;
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    if (req.rawHeaders[i].toLowerCase() === 'authorization') n += 1;
  }
  return n;
}

function createServer(ctx) {
  const server = http.createServer(function (req, res) {
    const send = function (r) {
      res.writeHead(r.status, {
        'Content-Type': r.type,
        'Content-Length': Buffer.byteLength(r.body),
        'Cache-Control': 'no-store',
        Connection: 'close'
      });
      res.end(r.body);
    };
    const h = req.headers;
    if (headSize(req) > MAX_HEAD) return send(core.errorBody(431, 'too_large'));
    const path = req.url.split('?')[0];
    // Only /v1/refresh changes anything, so it is the only POST; it takes no body.
    const wanted = path === '/v1/refresh' ? 'POST' : 'GET';
    if (req.method !== wanted)
      return send(core.errorBody(405, 'method_not_allowed'));
    if (
      (h['content-length'] && h['content-length'] !== '0') ||
      h['transfer-encoding']
    ) {
      return send(core.errorBody(400, 'body_not_allowed'));
    }
    if (authorizationCount(req) > 1)
      return send(core.errorBody(400, 'bad_request'));
    const request = {
      path: path,
      bearer: bearerOf(req),
      ip: req.socket.remoteAddress,
      localIp: req.socket.localAddress
    };
    core.respond(ctx, request).then(send, function () {
      send(core.errorBody(500, 'internal'));
    });
  });
  server.maxConnections = MAX_CONNECTIONS; // a fifth connection is closed
  server.timeout = DEADLINE_MS;
  server.headersTimeout = DEADLINE_MS;
  server.keepAliveTimeout = 1;
  server.on('clientError', function (err, socket) {
    if (socket.writable)
      socket.end(
        'HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'
      );
  });
  return server;
}

module.exports = { createServer, MAX_HEAD, MAX_CONNECTIONS, DEADLINE_MS };
