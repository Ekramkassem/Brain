'use strict';

/**
 * Pure Node.js Rithmic R | Protocol API Client (WebSocket over TLS + Protobuf)
 *
 * Connects directly to Rithmic Paper Trading / Live / Test TICKER_PLANT using
 * Rithmic's official CA certificate (certs/rithmic_ca.pem), with zero external dependencies.
 *
 * Supported messages:
 *   - RequestRithmicSystemInfo (16) / ResponseRithmicSystemInfo (17)
 *   - RequestLogin (10) / ResponseLogin (11) / RequestLogout (12)
 *   - RequestHeartbeat (18) / ResponseHeartbeat (19)
 *   - Reject (75) / ForcedLogout (77)
 *   - RequestMarketDataUpdate (100) / ResponseMarketDataUpdate (101)
 *   - RequestFrontMonthContract (113) / ResponseFrontMonthContract (114)
 *   - LastTrade (150) / BestBidOffer (151)
 */

const tls = require('node:tls');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const CA_PATH = path.join(__dirname, 'certs', 'rithmic_ca.pem');

const GATEWAYS = {
  'chicago':     'wss://rprotocol.rithmic.com:443',
  'europe':      'wss://rprotocol-ie.rithmic.com:443',
  'frankfurt':   'wss://rprotocol-de.rithmic.com:443',
  'singapore':   'wss://rprotocol-sg.rithmic.com:443',
  'sydney':      'wss://rprotocol-au.rithmic.com:443',
  'test':        'wss://rituz00100.rithmic.com:443'
};

// ==================== MINIMAL PROTOBUF WIRE CODEC ====================
function encodeVarint(val) {
  let n = typeof val === 'bigint' ? val : BigInt(Math.trunc(val));
  if (n < 0n) n = BigInt.asUintN(64, n);
  const out = [];
  while (n >= 0x80n) {
    out.push(Number((n & 0x7fn) | 0x80n));
    n >>= 7n;
  }
  out.push(Number(n));
  return Buffer.from(out);
}

function encodeKey(fieldNum, wireType) {
  return encodeVarint((BigInt(fieldNum) << 3n) | BigInt(wireType));
}

function pbInt32(fieldNum, val) {
  if (val == null || val === 0) return Buffer.alloc(0);
  return Buffer.concat([encodeKey(fieldNum, 0), encodeVarint(val)]);
}

function pbBool(fieldNum, val) {
  if (!val) return Buffer.alloc(0);
  return Buffer.concat([encodeKey(fieldNum, 0), Buffer.from([1])]);
}

function pbString(fieldNum, val) {
  if (val == null || val === '') return Buffer.alloc(0);
  const strBuf = Buffer.from(String(val), 'utf8');
  return Buffer.concat([encodeKey(fieldNum, 2), encodeVarint(strBuf.length), strBuf]);
}

function pbDecodeFields(buf) {
  const fields = new Map();
  let off = 0;
  const len = buf.length;

  const readVarint = () => {
    let result = 0n;
    let shift = 0n;
    while (off < len) {
      const b = buf[off++];
      result |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) return result;
      shift += 7n;
      if (shift > 70n) throw new Error('Malformed varint');
    }
    throw new Error('Truncated varint');
  };

  while (off < len) {
    const key = readVarint();
    const fieldNum = Number(key >> 3n);
    const wire = Number(key & 7n);
    let val;
    if (wire === 0) {
      val = readVarint();
    } else if (wire === 1) {
      if (off + 8 > len) break;
      val = buf.subarray(off, off + 8);
      off += 8;
    } else if (wire === 2) {
      const slen = Number(readVarint());
      if (off + slen > len) break;
      val = buf.subarray(off, off + slen);
      off += slen;
    } else if (wire === 5) {
      if (off + 4 > len) break;
      val = buf.subarray(off, off + 4);
      off += 4;
    } else {
      break;
    }
    if (!fields.has(fieldNum)) fields.set(fieldNum, []);
    fields.get(fieldNum).push({ wire, val });
  }
  return fields;
}

function getInt(fields, num, def = 0) {
  const arr = fields.get(num);
  if (!arr || !arr.length) return def;
  const v = arr[arr.length - 1].val;
  return typeof v === 'bigint' ? Number(BigInt.asIntN(32, v)) : def;
}

function getUInt(fields, num, def = 0) {
  const arr = fields.get(num);
  if (!arr || !arr.length) return def;
  const v = arr[arr.length - 1].val;
  return typeof v === 'bigint' ? Number(v) : def;
}

function getDouble(fields, num, def = 0) {
  const arr = fields.get(num);
  if (!arr || !arr.length) return def;
  const b = arr[arr.length - 1].val;
  return Buffer.isBuffer(b) && b.length === 8 ? b.readDoubleLE(0) : def;
}

function getString(fields, num, def = '') {
  const arr = fields.get(num);
  if (!arr || !arr.length) return def;
  const b = arr[arr.length - 1].val;
  return Buffer.isBuffer(b) ? b.toString('utf8') : def;
}

function getStrings(fields, num) {
  const arr = fields.get(num);
  if (!arr) return [];
  return arr.filter(x => Buffer.isBuffer(x.val)).map(x => x.val.toString('utf8'));
}

// ==================== PURE NODE RFC 6455 TLS WEBSOCKET ====================
class RithmicWebSocket extends EventEmitter {
  constructor(urlStr, options = {}) {
    super();
    this.url = new URL(urlStr);
    this.options = options;
    this.socket = null;
    this.upgraded = false;
    this.rxBuf = Buffer.alloc(0);
    this.fragBuf = [];
    this.closed = false;
  }

  connect() {
    return new Promise((resolve, reject) => {
      const host = this.url.hostname;
      const port = Number(this.url.port) || 443;
      const reqPath = (this.url.pathname || '/') + (this.url.search || '');
      const ca = fs.existsSync(CA_PATH) ? fs.readFileSync(CA_PATH) : undefined;

      const wsKey = crypto.randomBytes(16).toString('base64');
      let settled = false;
      const fail = err => {
        if (!settled) { settled = true; reject(err); }
      };

      const tlsOpts = {
        host,
        port,
        servername: host,
        rejectUnauthorized: this.options.rejectUnauthorized !== undefined ? this.options.rejectUnauthorized : false
      };
      if (ca) tlsOpts.ca = [ca];

      this.socket = tls.connect(tlsOpts, () => {
        const req =
          `GET ${reqPath} HTTP/1.1\r\n` +
          `Host: ${host}:${port}\r\n` +
          `Upgrade: websocket\r\n` +
          `Connection: Upgrade\r\n` +
          `Sec-WebSocket-Key: ${wsKey}\r\n` +
          `Sec-WebSocket-Version: 13\r\n` +
          `User-Agent: OrderFlowBrainStudio/1.0\r\n\r\n`;
        this.socket.write(req);
      });

      this.socket.setNoDelay(true);
      this.socket.setTimeout(15000, () => {
        if (!this.upgraded) {
          this.close();
          fail(new Error(`Connection timed out (${host}:${port})`));
        }
      });
      this.socket.on('error', err => {
        fail(err);
        if (this.listenerCount('error') > 0) this.emit('error', err);
      });
      this.socket.on('close', () => {
        this.closed = true;
        if (!settled) fail(new Error('WebSocket closed before handshake'));
        this.emit('close');
      });

      this.socket.on('data', chunk => {
        this.rxBuf = Buffer.concat([this.rxBuf, chunk]);
        if (!this.upgraded) {
          const idx = this.rxBuf.indexOf('\r\n\r\n');
          if (idx < 0) return;
          const headerStr = this.rxBuf.subarray(0, idx).toString('utf8');
          this.rxBuf = this.rxBuf.subarray(idx + 4);
          if (!/^HTTP\/1\.1\s+101\b/i.test(headerStr)) {
            const firstLine = headerStr.split('\r\n')[0];
            this.close();
            return fail(new Error(`WebSocket upgrade failed: ${firstLine}`));
          }
          this.socket.setTimeout(0);
          this.upgraded = true;
          settled = true;
          resolve();
          if (this.rxBuf.length) this._drainFrames();
        } else {
          this._drainFrames();
        }
      });
    });
  }

  _drainFrames() {
    while (this.rxBuf.length >= 2) {
      const b0 = this.rxBuf[0];
      const b1 = this.rxBuf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let off = 2;

      if (payloadLen === 126) {
        if (this.rxBuf.length < 4) return;
        payloadLen = this.rxBuf.readUInt16BE(2);
        off = 4;
      } else if (payloadLen === 127) {
        if (this.rxBuf.length < 10) return;
        payloadLen = Number(this.rxBuf.readBigUInt64BE(2));
        off = 10;
      }

      const maskLen = masked ? 4 : 0;
      if (this.rxBuf.length < off + maskLen + payloadLen) return;

      let payload = this.rxBuf.subarray(off + maskLen, off + maskLen + payloadLen);
      if (masked) {
        const mask = this.rxBuf.subarray(off, off + 4);
        payload = Buffer.from(payload);
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      }
      this.rxBuf = this.rxBuf.subarray(off + maskLen + payloadLen);

      if (opcode === 0x8) {
        this.close();
        return;
      } else if (opcode === 0x9) {
        this._sendFrame(0xA, payload);
      } else if (opcode === 0xA) {
        // Pong
      } else if (opcode === 0x2 || opcode === 0x1 || opcode === 0x0) {
        if (fin && this.fragBuf.length === 0) {
          this.emit('message', payload);
        } else {
          this.fragBuf.push(payload);
          if (fin) {
            const full = Buffer.concat(this.fragBuf);
            this.fragBuf = [];
            this.emit('message', full);
          }
        }
      }
    }
  }

  _sendFrame(opcode, data) {
    if (!this.socket || this.closed || this.socket.destroyed) return;
    const payload = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const len = payload.length;
    const mask = crypto.randomBytes(4);
    let header;
    if (len < 126) {
      header = Buffer.alloc(6);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | len;
      mask.copy(header, 2);
    } else if (len < 65536) {
      header = Buffer.alloc(8);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 126;
      header.writeUInt16BE(len, 2);
      mask.copy(header, 4);
    } else {
      header = Buffer.alloc(14);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(len), 2);
      mask.copy(header, 10);
    }
    const masked = Buffer.alloc(len);
    for (let i = 0; i < len; i++) masked[i] = payload[i] ^ mask[i & 3];
    this.socket.write(Buffer.concat([header, masked]));
  }

  sendBinary(buf) {
    this._sendFrame(0x2, buf);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    try { this._sendFrame(0x8, Buffer.alloc(0)); } catch {}
    try { this.socket?.end(); this.socket?.destroy(); } catch {}
  }
}

// ==================== RITHMIC CLIENT (TICKER PLANT) ====================
class RithmicTickerClient extends EventEmitter {
  constructor(config = {}) {
    super();
    this.user = config.user || '';
    this.password = config.password || '';
    this.systemName = config.systemName || 'Rithmic Paper Trading';
    this.gateway = config.gateway || 'chicago';
    this.url = config.url || GATEWAYS[this.gateway] || GATEWAYS.chicago;
    this.appName = config.appName || 'OrderFlowBrainStudio';
    this.appVersion = config.appVersion || '1.0';
    this.ws = null;
    this.hbTimer = null;
    this.connected = false;
    this.loggedIn = false;
    this.pending = new Map();
  }

  _packRithmic(payloadBuf) {
    const out = Buffer.alloc(4 + payloadBuf.length);
    out.writeInt32BE(payloadBuf.length, 0);
    payloadBuf.copy(out, 4);
    return out;
  }

  _sendProto(payloadBuf) {
    if (!this.ws || this.ws.closed) throw new Error('Rithmic WebSocket not connected');
    this.ws.sendBinary(this._packRithmic(payloadBuf));
  }

  _waitFor(templateId, timeoutMs = 12000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(templateId);
        reject(new Error(`Rithmic timeout waiting for template ${templateId}`));
      }, timeoutMs);
      this.pending.set(templateId, { resolve, reject, timer });
    });
  }

  async connect() {
    this.ws = new RithmicWebSocket(this.url, { rejectUnauthorized: false });
    this.ws.on('message', buf => this._onMessage(buf));
    this.ws.on('error', err => {
      if (this.listenerCount('error') > 0) this.emit('error', err);
    });
    this.ws.on('close', () => {
      this._stopHeartbeat();
      const was = this.connected;
      this.connected = false;
      this.loggedIn = false;
      if (was) this.emit('disconnected');
    });

    await this.ws.connect();
    this.connected = true;

    const loginBuf = Buffer.concat([
      pbInt32(154467, 10),                   // RequestLogin
      pbString(153634, '3.9'),               // template_version
      pbString(132760, 'login'),             // user_msg
      pbString(131003, this.user),           // user
      pbString(130004, this.password),       // password
      pbString(130002, this.appName),        // app_name
      pbString(131803, this.appVersion),     // app_version
      pbString(153628, this.systemName),     // system_name
      pbInt32(153621, 1)                     // infra_type = TICKER_PLANT
    ]);

    const waitLogin = this._waitFor(11, 15000);
    this._sendProto(loginBuf);
    const resp = await waitLogin;

    const rpCodes = getStrings(resp, 132766);
    if (rpCodes.length && rpCodes[0] !== '0') {
      this.disconnect();
      if (rpCodes[0] === '13') {
        throw new Error(
          `Rithmic Login rejected (13 · ${rpCodes.slice(1).join(' ') || 'permission denied'}). ` +
          `To fix: (1) Sign in once to R|Trader Pro (Rithmic Paper Trading) to accept CME Market Data Agreements, then close R|Trader Pro/NinjaTrader; ` +
          `(2) Ensure this demo login has R|Protocol API enabled or enter your Rithmic-assigned App Name.`
        );
      }
      throw new Error(`Rithmic Login rejected (${rpCodes.join(' · ')})`);
    }

    this.loggedIn = true;
    // Required by R|Protocol API immediately after successful login
    try {
      const now = Math.floor(Date.now() / 1000);
      this._sendProto(Buffer.concat([pbInt32(154467, 18), pbInt32(150100, now), pbInt32(150101, 0)]));
    } catch {}
    const hbSec = Math.max(10, Math.min(60, Math.floor(getDouble(resp, 153633, 30))));
    this._startHeartbeat(hbSec);

    return {
      fcmId: getString(resp, 154013),
      ibId: getString(resp, 154014),
      uniqueUserId: getString(resp, 153428),
      heartbeatInterval: hbSec
    };
  }

  async querySystems() {
    this.ws = new RithmicWebSocket(this.url, { rejectUnauthorized: false });
    this.ws.on('message', buf => this._onMessage(buf));
    await this.ws.connect();
    try {
      const req = Buffer.concat([pbInt32(154467, 16)]); // RequestRithmicSystemInfo
      const wait = this._waitFor(17, 10000);
      this._sendProto(req);
      const resp = await wait;
      return getStrings(resp, 153628);
    } finally {
      this.ws.close();
    }
  }

  async resolveFrontMonth(rootSymbol = 'NQ', exchange = 'CME') {
    const clean = String(rootSymbol || 'NQ').trim().toUpperCase();
    // If user specified exact futures contract like NQZ6 or NQH26, use directly
    if (/^[A-Z]{1,4}[FGHJKMNQUVXZ]\d{1,2}$/.test(clean)) {
      return clean;
    }
    const req = Buffer.concat([
      pbInt32(154467, 113),                  // RequestFrontMonthContract
      pbString(110100, clean),               // symbol
      pbString(110101, exchange),            // exchange
      pbBool(154352, false)                  // need_updates
    ]);
    const wait = this._waitFor(114, 10000);
    this._sendProto(req);
    const resp = await wait;
    const rpCodes = getStrings(resp, 132766);
    if (rpCodes.length && rpCodes[0] !== '0') {
      throw new Error(`Front-month lookup failed for ${clean}.${exchange}: ${rpCodes.join(' ')}`);
    }
    return getString(resp, 157095) || getString(resp, 110100) || clean;
  }

  async subscribeMarketData(symbol, exchange = 'CME') {
    const req = Buffer.concat([
      pbInt32(154467, 100),                  // RequestMarketDataUpdate
      pbString(110100, symbol),              // symbol
      pbString(110101, exchange),            // exchange
      pbInt32(100000, 1),                    // request = SUBSCRIBE (1)
      pbInt32(154211, 3)                     // update_bits = LAST_TRADE (1) | BBO (2)
    ]);
    const wait = this._waitFor(101, 10000);
    this._sendProto(req);
    const resp = await wait;
    const rpCodes = getStrings(resp, 132766);
    if (rpCodes.length && rpCodes[0] !== '0') {
      throw new Error(`Market data subscribe failed for ${symbol}.${exchange}: ${rpCodes.join(' ')}`);
    }
    return true;
  }

  _startHeartbeat(sec) {
    this._stopHeartbeat();
    this.hbTimer = setInterval(() => {
      if (!this.ws || this.ws.closed) return;
      try {
        const now = Math.floor(Date.now() / 1000);
        const hb = Buffer.concat([
          pbInt32(154467, 18),               // RequestHeartbeat
          pbInt32(150100, now),
          pbInt32(150101, 0)
        ]);
        this._sendProto(hb);
      } catch {}
    }, sec * 1000);
  }

  _stopHeartbeat() {
    if (this.hbTimer) { clearInterval(this.hbTimer); this.hbTimer = null; }
  }

  _onMessage(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 5) return;
    const raw = buf.subarray(4);
    let fields;
    try {
      fields = pbDecodeFields(raw);
    } catch {
      return;
    }
    const tid = getInt(fields, 154467, -1);

    if (this.pending.has(tid)) {
      const p = this.pending.get(tid);
      clearTimeout(p.timer);
      this.pending.delete(tid);
      p.resolve(fields);
      return;
    }

    if (tid === 150) {
      const bits = getUInt(fields, 149138, 0);
      if ((bits & 1) === 0) return;
      const price = getDouble(fields, 100006, 0);
      const size = getInt(fields, 100178, 0);
      if (!(price > 0) || !(size > 0)) return;
      const agg = getInt(fields, 112003, 0); // 1=BUY(Ask), 2=SELL(Bid)
      const ssboe = getInt(fields, 150100, 0);
      const usecs = getInt(fields, 150101, 0);
      const epochMs = ssboe > 0 ? ssboe * 1000 + Math.floor(usecs / 1000) : Date.now();
      this.emit('trade', {
        symbol: getString(fields, 110100),
        price,
        size,
        side: agg === 1 ? 'B' : agg === 2 ? 'A' : '',
        epochMs
      });
    } else if (tid === 151) {
      const bits = getUInt(fields, 149138, 0);
      const bid = (bits & 1) ? getDouble(fields, 100022, 0) : 0;
      const ask = (bits & 2) ? getDouble(fields, 100025, 0) : 0;
      const bidSize = getInt(fields, 100030, 0);
      const askSize = getInt(fields, 100031, 0);
      this.emit('bbo', {
        symbol: getString(fields, 110100),
        bid,
        ask,
        bidSize,
        askSize,
        epochMs: Date.now()
      });
    } else if (tid === 75 || tid === 77) {
      const msg = getStrings(fields, 132766).join(' · ') || (tid === 77 ? 'Forced logout (duplicate session)' : 'Request rejected');
      if (this.listenerCount('error') > 0) this.emit('error', new Error(`Rithmic (${tid}): ${msg}`));
      if (tid === 77) this.disconnect();
    }
  }

  disconnect() {
    this._stopHeartbeat();
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error('Disconnected'));
    }
    this.pending.clear();
    if (this.ws && !this.ws.closed) {
      try {
        if (this.loggedIn) this._sendProto(Buffer.concat([pbInt32(154467, 12)]));
      } catch {}
      this.ws.close();
    }
    this.connected = false;
    this.loggedIn = false;
  }
}

// ==================== BUILT-IN LIVE TICK SIMULATOR ====================
class SimulatedTickFeed extends EventEmitter {
  constructor(config = {}) {
    super();
    this.symbol = config.symbol || 'NQZ6 (SIM)';
    this.price = config.basePrice && config.basePrice > 0 ? config.basePrice : 25450.0;
    this.bid = +(this.price - 0.25).toFixed(2);
    this.ask = +this.price.toFixed(2);
    this.timer = null;
    this.drift = 1;
  }

  start() {
    this.stop();
    let step = 0;
    this.timer = setInterval(() => {
      step++;
      // Random walk with directional bursts so 40-Range bars close naturally every few seconds
      if (step % 45 === 0) this.drift = Math.random() < 0.5 ? 1 : -1;
      const move = Math.random() < 0.58 ? this.drift * 0.25 : -this.drift * 0.25;
      this.price = +(Math.round((this.price + move) / 0.25) * 0.25).toFixed(2);
      const isBuy = Math.random() < (this.drift > 0 ? 0.62 : 0.38);
      this.bid = +(this.price - (isBuy ? 0.25 : 0)).toFixed(2);
      this.ask = +(this.price + (isBuy ? 0 : 0.25)).toFixed(2);
      const bidSize = 1 + Math.floor(Math.random() * 8);
      const askSize = 1 + Math.floor(Math.random() * 8);
      const now = Date.now();
      this.emit('bbo', { symbol: this.symbol, bid: this.bid, ask: this.ask, bidSize, askSize, epochMs: now });
      this.emit('trade', {
        symbol: this.symbol,
        price: this.price,
        size: 1 + Math.floor(Math.random() * 7),
        side: isBuy ? 'B' : 'A',
        epochMs: now
      });
    }, 35); // ~28 ticks/sec
  }

  stop() {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
  }
}

module.exports = {
  RithmicTickerClient,
  SimulatedTickFeed,
  GATEWAYS
};
