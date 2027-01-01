// Online rooms over WebRTC (PeerJS). The phone that creates a room is the host:
// it keeps everyone's health and decides hits, and the other phones connect
// to it directly. No game server of our own is needed, which is what lets the
// game run from GitHub Pages.

const PREFIX = 'camshooter-v1-';
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

let PeerCtor = null;
async function getPeer() {
  if (!PeerCtor) PeerCtor = (await import('peerjs')).Peer;
  return PeerCtor;
}

export function makeCode() {
  let c = '';
  for (let i = 0; i < 4; i++) c += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  return c;
}

function openPeer(Peer, id) {
  return new Promise((resolve, reject) => {
    // window.CAMSHOOTER_PEER can point at your own PeerJS server (used for local testing).
    const opts = { debug: 1, ...(globalThis.CAMSHOOTER_PEER || {}) };
    const peer = id ? new Peer(id, opts) : new Peer(opts);
    let settled = false;
    const t = setTimeout(() => {
      settled = true;
      try { peer.destroy(); } catch { /* ignore */ }
      reject(new Error('Could not reach the matchmaking server. Check your internet.'));
    }, 15000);
    peer.on('open', () => { settled = true; clearTimeout(t); resolve(peer); });
    peer.on('error', (e) => {
      if (settled) return; // later errors are handled by the room code
      settled = true; clearTimeout(t);
      try { peer.destroy(); } catch { /* ignore */ }
      reject(e);
    });
  });
}

/**
 * Host a room. handlers: onMessage(fromId, msg), onLeave(id).
 * Returns { code, id, broadcast(msg), sendTo(id, msg), close() }.
 */
export async function hostRoom(handlers) {
  const Peer = await getPeer();
  let peer, code;
  for (let tries = 0; tries < 4; tries++) {
    code = makeCode();
    try { peer = await openPeer(Peer, PREFIX + code); break; } catch (e) {
      if (e?.type !== 'unavailable-id') throw e;
    }
  }
  if (!peer) throw new Error('Could not create a room. Try again.');
  const conns = new Map();
  peer.on('connection', (conn) => {
    conn.on('open', () => conns.set(conn.peer, conn));
    conn.on('data', (msg) => handlers.onMessage(conn.peer, msg));
    const gone = () => { if (conns.delete(conn.peer)) handlers.onLeave(conn.peer); };
    conn.on('close', gone);
    conn.on('error', gone);
  });
  peer.on('disconnected', () => { try { peer.reconnect(); } catch { /* ignore */ } });
  return {
    code,
    id: peer.id,
    broadcast(msg) { for (const c of conns.values()) if (c.open) c.send(msg); },
    sendTo(id, msg) { const c = conns.get(id); if (c?.open) c.send(msg); },
    close() { try { peer.destroy(); } catch { /* ignore */ } },
  };
}

/**
 * Join a room by code. handlers: onMessage(msg), onClose().
 * Returns { id, send(msg), close() }.
 */
export async function joinRoom(code, handlers) {
  const Peer = await getPeer();
  const peer = await openPeer(Peer);
  const conn = peer.connect(PREFIX + code.toUpperCase(), { reliable: true });
  try {
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('No room with that code, or it could not be reached.')), 12000);
      conn.on('open', () => { clearTimeout(t); resolve(); });
      peer.on('error', (e) => {
        clearTimeout(t);
        reject(e?.type === 'peer-unavailable' ? new Error('No room with that code.') : e);
      });
    });
  } catch (e) {
    try { peer.destroy(); } catch { /* ignore */ }
    throw e;
  }
  let closed = false;
  const done = () => { if (!closed) { closed = true; handlers.onClose(); } };
  conn.on('data', (msg) => handlers.onMessage(msg));
  conn.on('close', done);
  conn.on('error', done);
  return {
    id: peer.id,
    send(msg) { if (conn.open) conn.send(msg); },
    close() { closed = true; try { peer.destroy(); } catch { /* ignore */ } },
  };
}
