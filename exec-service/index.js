const http = require('http');
const { URL } = require('url');
const jwt = require('jsonwebtoken');
const { WebSocketServer } = require('ws');
const { runCode, LANGUAGES } = require('./runner');

const PORT = process.env.PORT || 3001;
const MAX_CODE_BYTES = 100 * 1024;
const HEARTBEAT_MS = 25000;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/plain' });
  res.end('exec-service is running');
});

// Default maxPayload is 100MB; nothing legitimate comes close to this.
const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });

// FRONT_END may list several origins separated by commas; a trailing slash
// (easy to paste from the browser bar) is ignored.
const normalizeOrigin = (o) => (o || '').trim().replace(/\/+$/, '');
const allowedOrigins = (process.env.FRONT_END || '')
  .split(',')
  .map(normalizeOrigin)
  .filter(Boolean);

const reject = (socket, status, message) => {
  socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
};

server.on('upgrade', (req, socket, head) => {
  const { pathname, searchParams } = new URL(req.url, 'http://localhost');
  if (pathname !== '/ws') {
    return reject(socket, 404, 'Not Found');
  }

  if (allowedOrigins.length && !allowedOrigins.includes(normalizeOrigin(req.headers.origin))) {
    return reject(socket, 403, 'Forbidden');
  }

  const token = searchParams.get('token');
  if (!token || !process.env.SECRET_KEY) {
    return reject(socket, 401, 'Unauthorized');
  }

  jwt.verify(token, process.env.SECRET_KEY, (err) => {
    if (err) {
      return reject(socket, 401, 'Unauthorized');
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });
});

wss.on('connection', (ws) => {
  let activeRun = null;
  // True from the moment a run is requested until it ends -- covers the
  // compile step, during which activeRun is not yet set.
  let busy = false;
  let closed = false;

  const send = (payload) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(payload));
  };

  // Hosting proxies drop WebSockets that are silent for ~60s, which would
  // cut off a program that is waiting for the student to type input.
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', async (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return send({ type: 'error', message: 'Invalid message' });
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'run') {
      if (busy) {
        return send({ type: 'error', message: 'Run already in progress' });
      }
      if (!LANGUAGES[msg.language]) {
        return send({ type: 'error', message: 'Unsupported language' });
      }
      if (typeof msg.code !== 'string' || !msg.code.trim()) {
        return send({ type: 'error', message: 'Code is required' });
      }
      if (Buffer.byteLength(msg.code, 'utf-8') > MAX_CODE_BYTES) {
        return send({ type: 'error', message: 'Code is too large' });
      }

      busy = true;
      const done = () => {
        busy = false;
        activeRun = null;
      };
      try {
        const run = await runCode({
          language: msg.language,
          code: msg.code,
          onStdout: (data) => send({ type: 'stdout', data }),
          onStderr: (data) => send({ type: 'stderr', data }),
          onError: (message) => {
            send({ type: 'error', message });
            done();
          },
          onExit: (code, signal) => {
            send({ type: 'exit', code, signal });
            done();
          },
        });
        if (!run) return; // failed before starting; onError already sent
        if (closed) {
          run.kill(); // client left while we were compiling
          return;
        }
        if (busy) activeRun = run;
      } catch (err) {
        console.error('Run failed:', err);
        send({ type: 'error', message: 'Internal error while running code' });
        done();
      }
      return;
    }

    if (msg.type === 'stdin') {
      if (!activeRun || typeof msg.data !== 'string') return;
      activeRun.write(`${msg.data}\n`);
      return;
    }

    if (msg.type === 'kill') {
      if (activeRun) activeRun.kill();
      return;
    }
  });

  ws.on('close', () => {
    closed = true;
    if (activeRun) activeRun.kill();
  });

  ws.on('error', (err) => {
    console.error('WebSocket error:', err.message);
  });
});

const heartbeat = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (!ws.isAlive) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
  });
}, HEARTBEAT_MS);
wss.on('close', () => clearInterval(heartbeat));

server.listen(PORT, () => {
  console.log(`exec-service listening on port ${PORT}`);
});
