import { DurableObject } from "cloudflare:workers";

const MAX_PLAYERS = 120;
const FILTER_ABOVE = 24;
const VIEW_IN = 300;
const VIEW_OUT = 330;
const POSITION_BYTES = 17;
const ROOMS = new Set([
  "campus",
  "campus-2",
  "campus-3",
  "campus-4",
  "campus-5",
  "campus-6",
  "campus-7",
  "campus-8",
]);

const DEFAULT_LOOK = "mh2a1f199a1a1f";
const LOOK = /^[mf][ht][0-9a-f]{12}$/;

const EMOJI = new Set([
  "👋",
  "😊",
  "😂",
  "❤️",
  "🔥",
  "🎓",
  "📍",
  "👍",
  "🙌",
  "✨",
]);

const HOP_MIN_MS = 20_000;
const HOP_MAX_MS = 2 * 60 * 60 * 1000;
const HOP_TOP = 10;
const HOP_KEEP = 500;
const TAG_RANGE = 40;
const TAG_INVITE_MS = 25_000;
const TAG_COUNT_MS = 5_000;
const TAG_GAME_MS = 180_000;
const TAG_IMMUNE_MS = 3_000;
const TAG_RADIUS = 2.2;
const TAG_MAX = 8;

function safeLook(value) {
  return LOOK.test(value ?? "") ? value : DEFAULT_LOOK;
}

function safeName(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f<>]/g, "")
    .trim()
    .slice(0, 24);
}

function leaderboardName(value) {
  if (typeof value !== "string") return null;

  const name = value.normalize("NFKC").replace(/\s+/g, " ").trim();

  if (
    name.length < 1 ||
    name.length > 24 ||
    !/^[\p{L}\p{N}][\p{L}\p{N} .'-]*$/u.test(name)
  ) {
    return null;
  }

  const blocked = /\b(?:fuck|shit|bitch|cunt|nazi|hitler|kys)\b/i;

  return blocked.test(name) ? null : name;
}

function json(body, status = 200) {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function deviceKey(device) {
  const bytes = new TextEncoder().encode(`uottawa-hop:${device}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);

  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export class CampusRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.tagData = { games: [], invites: [] };
    this.positionViews = new Map();
    this.positionTimer = null;
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    const usedWireIds = new Set();
    for (const socket of ctx.getWebSockets()) {
      const player = socket.deserializeAttachment();
      if (Number.isInteger(player?.wireId) && player.wireId > 0) usedWireIds.add(player.wireId);
    }
    for (const socket of ctx.getWebSockets()) {
      const player = socket.deserializeAttachment();
      if (!player?.id || Number.isInteger(player.wireId) && player.wireId > 0) continue;
      let wireId = 1;
      while (usedWireIds.has(wireId)) wireId++;
      player.wireId = wireId;
      socket.serializeAttachment(player);
      usedWireIds.add(wireId);
    }
    ctx.blockConcurrencyWhile(async () => {
      this.tagData = await ctx.storage.get("tagData") ?? { games: [], invites: [] };
    });
  }

  socketsById() {
    return new Map(this.ctx.getWebSockets().map(socket => [socket.deserializeAttachment()?.id, socket]).filter(([id]) => !!id));
  }

  schedulePositions() {
    if (this.positionTimer) return;
    this.positionTimer = setTimeout(() => {
      this.positionTimer = null;
      this.flushPositions();
    }, 100);
  }

  flushPositions() {
    const all = this.ctx.getWebSockets()
      .map(socket => [socket, socket.deserializeAttachment()])
      .filter(([, player]) => player?.id);
    const crowded = all.length > FILTER_ABOVE;
    for (const [socket, recipient] of all) {
      if (socket.readyState !== 1 || !recipient.lastMove) continue;
      let view = this.positionViews.get(socket);
      if (!view) { view = new Map(); this.positionViews.set(socket, view); }
      const entries = [];
      for (const [, player] of all) {
        if (player.id === recipient.id || !player.lastMove) continue;
        const seen = view.get(player.wireId);
        const distance = Math.hypot(player.x - recipient.x, player.z - recipient.z);
        const visible = !crowded || distance <= (seen === undefined ? VIEW_IN : VIEW_OUT);
        if (!visible) {
          if (seen !== undefined) { entries.push([player, true]); view.delete(player.wireId); }
        } else if (seen !== player.lastMove) {
          entries.push([player, false]); view.set(player.wireId, player.lastMove);
        }
      }
      if (!entries.length) continue;
      const data = new DataView(new ArrayBuffer(4 + entries.length * POSITION_BYTES));
      data.setUint8(0, 2);
      data.setUint16(2, entries.length, true);
      entries.forEach(([player, gone], index) => {
        const offset = 4 + index * POSITION_BYTES;
        data.setUint16(offset, player.wireId, true);
        data.setUint16(offset + 2, Math.round((((player.yaw % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) * 65536 / (Math.PI * 2)) & 65535, true);
        data.setUint8(offset + 4, (gone ? 128 : 0) | (player.riding ? 1 : 0) | ((player.mode & 7) << 1));
        data.setFloat32(offset + 5, player.x, true);
        data.setFloat32(offset + 9, player.y, true);
        data.setFloat32(offset + 13, player.z, true);
      });
      try { socket.send(data.buffer); } catch { this.positionViews.delete(socket); }
    }
  }

  sendTo(id, message) {
    const socket = this.socketsById().get(id);
    if (socket?.readyState === 1) socket.send(JSON.stringify(message));
  }

  gameOf(id) {
    return this.tagData.games.find(game => game.members.includes(id));
  }

  async saveTag() {
    await this.ctx.storage.put("tagData", this.tagData);
    if (this.tagData.games.length) await this.ctx.storage.setAlarm(Date.now() + 200);
  }

  tagBroadcast(game, message) {
    for (const id of game.members) this.sendTo(id, message);
  }

  tagState(game, now = Date.now()) {
    const sockets = this.socketsById();
    this.tagBroadcast(game, { type: "tag", game: {
      id: game.id, fun: game.fun, it: game.it,
      start: Math.max(0, game.startedAt - now),
      left: Math.max(0, game.endAt - now),
      immune: Math.max(0, game.immuneUntil - now),
      players: game.members.map(id => ({ id, name: safeName(sockets.get(id)?.deserializeAttachment()?.name) })),
    } });
  }

  async tagEnd(game, now = Date.now()) {
    if (game.it && now > game.since) {
      game.time[game.it] = (game.time[game.it] ?? 0) + Math.max(0, Math.min(now, game.endAt) - game.since);
    }
    const sockets = this.socketsById();
    const results = game.members.map(id => ({
      id, name: safeName(sockets.get(id)?.deserializeAttachment()?.name),
      ms: Math.round(game.time[id] ?? 0),
    })).sort((a, b) => a.ms - b.ms);
    this.tagBroadcast(game, { type: "tagend", results });
    this.tagData.games = this.tagData.games.filter(item => item.id !== game.id);
    await this.saveTag();
  }

  async tagLeave(id, notify = true) {
    const game = this.gameOf(id);
    if (!game) return;
    const now = Date.now();
    if (game.it === id && now > game.since) {
      game.time[id] = (game.time[id] ?? 0) + Math.max(0, Math.min(now, game.endAt) - game.since);
      game.since = now;
    }
    game.members = game.members.filter(member => member !== id);
    if (notify) this.sendTo(id, { type: "tagend", left: true, results: [] });
    if (game.members.length < 2) {
      await this.tagEnd(game, now);
      return;
    }
    if (game.it === id) {
      game.it = game.members[Math.floor(Math.random() * game.members.length)];
      game.since = Math.max(now, game.startedAt);
      game.immuneUntil = now + TAG_IMMUNE_MS;
    }
    this.tagState(game, now);
    await this.saveTag();
  }

  async tagTick(now = Date.now()) {
    const sockets = this.socketsById();
    for (const game of [...this.tagData.games]) {
      if (now >= game.endAt) { await this.tagEnd(game, now); continue; }
      if (now < game.startedAt || now < game.immuneUntil) continue;
      const it = sockets.get(game.it)?.deserializeAttachment();
      if (!it?.lastMove) continue;
      for (const id of game.members) {
        if (id === game.it) continue;
        const runner = sockets.get(id)?.deserializeAttachment();
        if (!runner?.lastMove || Math.abs(runner.y - it.y) > 2.5 ||
          Math.hypot(runner.x - it.x, runner.z - it.z) > TAG_RADIUS) continue;
        game.time[game.it] = (game.time[game.it] ?? 0) + now - game.since;
        const by = game.it;
        game.it = id;
        game.since = now;
        game.immuneUntil = now + TAG_IMMUNE_MS;
        this.tagBroadcast(game, { type: "tagged", by, it: id });
        this.tagState(game, now);
        await this.saveTag();
        break;
      }
    }
  }

  async alarm() {
    await this.tagTick();
    if (this.tagData.games.length) await this.ctx.storage.setAlarm(Date.now() + 200);
  }

  async tagMessage(socket, player, message, now) {
    if (message.type === "tagquit") return this.tagLeave(player.id);
    const sockets = this.socketsById();
    if (message.type === "tagask") {
      this.tagData.invites = this.tagData.invites.filter(invite => now - invite.at <= TAG_INVITE_MS);
      const target = sockets.get(message.to)?.deserializeAttachment();
      const game = this.gameOf(player.id);
      if (!target || target.id === player.id || !player.lastMove || !target.lastMove ||
        this.gameOf(target.id) || (game && game.members.length >= TAG_MAX) ||
        now - (player.lastAsk ?? 0) < 2000 ||
        Math.hypot(target.x - player.x, target.z - player.z) > TAG_RANGE) return;
      player.lastAsk = now;
      socket.serializeAttachment(player);
      this.tagData.invites = this.tagData.invites.filter(invite => invite.to !== target.id || invite.from !== player.id);
      this.tagData.invites.push({ from: player.id, to: target.id, at: now, fun: game ? game.fun : !!message.fun });
      this.sendTo(target.id, { type: "tagask", from: player.id, name: player.name, fun: game ? game.fun : !!message.fun, n: game?.members.length ?? 1 });
      this.sendTo(player.id, { type: "tagsent", to: target.id });
      await this.saveTag();
      return;
    }
    if (message.type !== "tagyes" && message.type !== "tagno") return;
    const invite = this.tagData.invites.find(item => item.to === player.id && item.from === message.from);
    this.tagData.invites = this.tagData.invites.filter(item => item !== invite);
    if (!invite || now - invite.at > TAG_INVITE_MS || this.gameOf(player.id)) return;
    const asker = sockets.get(invite.from)?.deserializeAttachment();
    if (!asker) return;
    if (message.type === "tagno") {
      this.sendTo(asker.id, { type: "tagno", id: player.id });
      await this.saveTag();
      return;
    }
    let game = this.gameOf(asker.id);
    if (game) {
      if (game.members.length >= TAG_MAX) return;
      game.members.push(player.id);
      game.time[player.id] = 0;
    } else {
      const startedAt = now + TAG_COUNT_MS;
      game = { id: crypto.randomUUID(), fun: invite.fun, members: [asker.id, player.id],
        it: Math.random() < 0.5 ? asker.id : player.id, startedAt,
        endAt: startedAt + TAG_GAME_MS, immuneUntil: 0, since: startedAt,
        time: { [asker.id]: 0, [player.id]: 0 } };
      this.tagData.games.push(game);
    }
    this.tagState(game, now);
    await this.saveTag();
  }

  async fetch(request) {
    const url = new URL(request.url);

    if (url.pathname === "/api/hop") {
      return this.hop(request);
    }

    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("WebSocket required", { status: 426 });
    }

    const room = url.searchParams.get("room") ?? "campus";
    if (!ROOMS.has(room)) {
      return new Response("Unknown room", { status: 404 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    const sockets = this.ctx.getWebSockets();

    if (sockets.length >= MAX_PLAYERS) {
      this.ctx.acceptWebSocket(server);
      server.send(
        JSON.stringify({
          type: "full",
          room,
        }),
      );
      server.close(1000, "Room full");

      return new Response(null, {
        status: 101,
        webSocket: client,
      });
    }

    const usedWireIds = new Set(sockets.map(socket => socket.deserializeAttachment()?.wireId));
    let wireId = 1;
    while (usedWireIds.has(wireId)) wireId++;
    const id = crypto.randomUUID();
    const player = {
      id,
      wireId,
      x: 0,
      y: 0,
      z: 80,
      yaw: 0,
      mode: 0,
      riding: false,
      look: safeLook(url.searchParams.get("look")),
      // Guest labels use room-local Student numbers; they may repeat across rooms.
      // A chosen character name is still available locally and for hop times.
      name: `Student ${wireId}`,
      lastMove: 0,
      lastProfile: 0,
      lastEmoji: 0,
      emojiTimes: [],
    };

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(player);

    const players = sockets
      .map((socket) => socket.deserializeAttachment())
      .filter(Boolean)
      .map(({ id, wireId, x, y, z, yaw, mode, riding, look, name }) => ({
        id,
        wireId,
        x,
        y: y ?? 0,
        z,
        yaw: yaw ?? 0,
        mode: mode ?? 0,
        riding: !!riding,
        look: safeLook(look),
        name: safeName(name),
      }));

    server.send(
      JSON.stringify({
        type: "welcome",
        id,
        name: player.name,
        room,
        players,
      }),
    );

    this.broadcast(
      {
        type: "join",
        id,
        wireId,
        x: player.x,
        y: player.y,
        z: player.z,
        yaw: player.yaw,
        mode: player.mode,
        riding: player.riding,
        look: player.look,
        name: player.name,
      },
      server,
    );

    this.schedulePositions();

    return new Response(null, {
      status: 101,
      webSocket: client,
    });
  }

  async hop(request) {
    const sql = this.ctx.storage.sql;
    const mode = new URL(request.url).searchParams.get("mode") || "regular";
    if (mode !== "regular" && mode !== "fun") return json({ error: "mode" }, 400);

    sql.exec(`
      CREATE TABLE IF NOT EXISTS hop_times (
        device TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        ms INTEGER NOT NULL,
        at INTEGER NOT NULL
      )
    `);
    sql.exec(`
      CREATE TABLE IF NOT EXISTS hop_times_v2 (
        device TEXT NOT NULL,
        mode TEXT NOT NULL,
        name TEXT NOT NULL,
        ms INTEGER NOT NULL,
        at INTEGER NOT NULL,
        PRIMARY KEY (device, mode)
      )
    `);
    sql.exec("INSERT OR IGNORE INTO hop_times_v2 (device, mode, name, ms, at) SELECT device, 'regular', name, ms, at FROM hop_times");
    sql.exec("DELETE FROM hop_times");

    const top = () =>
      sql
        .exec("SELECT name, ms FROM hop_times_v2 WHERE mode = ? ORDER BY ms, at LIMIT ?", mode, HOP_TOP)
        .toArray();

    if (request.method === "GET") {
      return json({ times: top() });
    }

    if (request.method !== "POST") {
      return json({ error: "method" }, 405);
    }

    let entry;

    try {
      entry = await request.json();
    } catch {
      return json({ error: "request" }, 400);
    }

    if (
      !entry ||
      typeof entry.device !== "string" ||
      !/^[0-9a-f]{64}$/.test(entry.device) ||
      !leaderboardName(entry.name) ||
      entry.mode !== mode ||
      !Number.isInteger(entry.ms) ||
      entry.ms < HOP_MIN_MS ||
      entry.ms > HOP_MAX_MS
    ) {
      return json({ error: "entry" }, 400);
    }

    const previous = sql
      .exec("SELECT ms FROM hop_times_v2 WHERE device = ? AND mode = ?", entry.device, mode)
      .one();

    const now = Date.now();

    if (!previous) {
      sql.exec(
        "INSERT INTO hop_times_v2 (device, mode, name, ms, at) VALUES (?, ?, ?, ?, ?)",
        entry.device,
        mode,
        entry.name,
        entry.ms,
        now,
      );
    } else if (entry.ms < previous.ms) {
      sql.exec(
        "UPDATE hop_times_v2 SET name = ?, ms = ?, at = ? WHERE device = ? AND mode = ?",
        entry.name,
        entry.ms,
        now,
        entry.device,
        mode,
      );
    } else {
      sql.exec(
        "UPDATE hop_times_v2 SET name = ? WHERE device = ? AND mode = ?",
        entry.name,
        entry.device,
        mode,
      );
    }

    sql.exec(
      `DELETE FROM hop_times_v2
       WHERE mode = ? AND device NOT IN (
         SELECT device FROM hop_times_v2 WHERE mode = ?
         ORDER BY ms, at LIMIT ?
       )`,
      mode,
      mode,
      HOP_KEEP,
    );

    return json({ times: top() });
  }

  broadcast(message, except) {
    const text = JSON.stringify(message);

    for (const socket of this.ctx.getWebSockets()) {
      if (socket !== except && socket.readyState === 1) {
        socket.send(text);
      }
    }
  }

  async webSocketMessage(socket, raw) {
    const player = socket.deserializeAttachment();
    if (!player) return;
    const now = Date.now();
    if (raw instanceof ArrayBuffer || ArrayBuffer.isView(raw)) {
      const buffer = raw instanceof ArrayBuffer ? raw : raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
      if (buffer.byteLength !== 16) return;
      const data = new DataView(buffer);
      if (data.getUint8(0) !== 1) return;
      const flags = data.getUint8(1);
      const x = data.getFloat32(4, true), y = data.getFloat32(8, true), z = data.getFloat32(12, true);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) ||
        Math.abs(x) > 2600 || y < -20 || y > 300 || Math.abs(z) > 2600 ||
        now - player.lastMove < 100) return;
      player.x = x; player.y = y; player.z = z;
      player.yaw = data.getUint16(2, true) * Math.PI * 2 / 65536;
      player.riding = !!(flags & 1);
      player.mode = (flags >> 1) & 7;
      player.lastMove = now;
      socket.serializeAttachment(player);
      this.schedulePositions();
      await this.tagTick(now);
      return;
    }
    if (typeof raw !== "string" || raw.length > 512) {
      return;
    }

    let message;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }

    if (!player || !message || typeof message !== "object") {
      return;
    }

    if (message.type === "move") {
      const x = message.x;
      const y = message.y;
      const z = message.z;
      const yaw = message.yaw;
      const mode = message.mode;
      const riding = message.riding;

      if (
        typeof x !== "number" ||
        typeof y !== "number" ||
        typeof z !== "number" ||
        typeof yaw !== "number" ||
        !Number.isInteger(mode) ||
        typeof riding !== "boolean" ||
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(z) ||
        !Number.isFinite(yaw) ||
        Math.abs(x) > 2600 ||
        y < -20 || y > 300 ||
        Math.abs(z) > 2600 ||
        Math.abs(yaw) > 100 ||
        mode < 0 || mode > 5 ||
        now - player.lastMove < 100
      ) {
        return;
      }

      player.x = x;
      player.y = y;
      player.z = z;
      player.yaw = yaw;
      player.mode = mode;
      player.riding = riding;
      player.lastMove = now;
      socket.serializeAttachment(player);

      this.schedulePositions();
      await this.tagTick(now);
      return;
    }

    if (["tagask", "tagyes", "tagno", "tagquit"].includes(message.type)) {
      await this.tagMessage(socket, player, message, now);
      return;
    }

    if (message.type === "profile") {
      if (
        typeof message.look !== "string" ||
        !LOOK.test(message.look) ||
        typeof message.name !== "string" ||
        message.name.length > 48 ||
        now - player.lastProfile < 250
      ) {
        return;
      }

      if (player.look === message.look) {
        return;
      }

      player.look = message.look;
      player.lastProfile = now;
      socket.serializeAttachment(player);

      this.broadcast(
        {
          type: "profile",
          id: player.id,
          look: player.look,
          name: player.name,
        },
        socket,
      );
      return;
    }

    if (message.type === "emoji") {
      const emojis = message.emojis;
      const recent = (player.emojiTimes ?? []).filter(
        (time) => now - time < 60000,
      );

      if (
        !Array.isArray(emojis) ||
        emojis.length < 1 ||
        emojis.length > 6 ||
        !emojis.every((emoji) => EMOJI.has(emoji)) ||
        now - player.lastEmoji < 250 ||
        recent.length >= 30
      ) {
        return;
      }

      player.lastEmoji = now;
      player.emojiTimes = [...recent, now];
      socket.serializeAttachment(player);

      this.broadcast({
        type: "emoji",
        id: player.id,
        emojis,
        at: now,
      });
    }
  }

  async webSocketClose(socket, code, reason) {
    const player = socket.deserializeAttachment();

    if (player) {
      this.positionViews.delete(socket);
      for (const view of this.positionViews.values()) view.delete(player.wireId);
      await this.tagLeave(player.id, false);
      this.tagData.invites = this.tagData.invites.filter(invite => invite.from !== player.id && invite.to !== player.id);
      await this.saveTag();
      this.broadcast(
        {
          type: "leave",
          id: player.id,
        },
        socket,
      );
    }

    if (
      code >= 1000 &&
      code < 5000 &&
      ![1004, 1005, 1006, 1015].includes(code)
    ) {
      socket.close(code, reason);
    } else {
      socket.close();
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/status") {
      return json({
        multiplayer: true,
        roomCapacity: MAX_PLAYERS,
        rooms: ROOMS.size,
      });
    }

    if (url.pathname === "/api/hop") {
      if (request.method !== "GET" && request.method !== "POST") {
        return json({ error: "method" }, 405);
      }

      const board = env.CAMPUS_ROOM.get(
        env.CAMPUS_ROOM.idFromName("leaderboard"),
      );
      const mode = url.searchParams.get("mode") || "regular";
      if (mode !== "regular" && mode !== "fun") return json({ error: "mode" }, 400);
      const boardUrl = new URL(`/api/hop?mode=${mode}`, url);

      if (request.method === "GET") {
        return board.fetch(
          new Request(boardUrl, {
            method: "GET",
          }),
        );
      }

      if (request.headers.get("Origin") !== url.origin) {
        return json({ error: "origin" }, 403);
      }

      let entry;

      try {
        const raw = await request.text();
        if (raw.length > 512) return json({ error: "request" }, 413);
        entry = JSON.parse(raw);
      } catch {
        return json({ error: "request" }, 400);
      }

      const name = leaderboardName(entry?.name);
      const ms = entry?.ms;
      const device = entry?.device;
      if (entry?.mode !== mode) return json({ error: "mode" }, 400);

      if (!name) return json({ error: "name" }, 400);

      if (
        typeof device !== "string" ||
        !/^[0-9a-f]{32}$/.test(device) ||
        !Number.isInteger(ms) ||
        ms < HOP_MIN_MS ||
        ms > HOP_MAX_MS
      ) {
        return json({ error: "time" }, 400);
      }

      return board.fetch(
        new Request(boardUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            device: await deviceKey(device),
            name,
            ms,
            mode,
          }),
        }),
      );
    }

    if (url.pathname === "/api/room") {
      const origin = request.headers.get("Origin");
      if (origin !== url.origin) {
        return new Response("Wrong origin", { status: 403 });
      }

      const room = url.searchParams.get("room") ?? "campus";
      if (!ROOMS.has(room)) {
        return new Response("Unknown room", { status: 404 });
      }

      const roomId = env.CAMPUS_ROOM.idFromName(room);

      return env.CAMPUS_ROOM.get(roomId).fetch(request);
    }

    if (url.pathname.startsWith("/api/")) {
      return new Response("Not found", { status: 404 });
    }

    return env.ASSETS.fetch(request);
  },
};
