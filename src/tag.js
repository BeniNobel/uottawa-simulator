import * as THREE from "three";
import "./tag.css";

const ASK_RANGE = 25;
const ASK_MS = 25_000;
const HOLD_MS = 1100;

const element = (tag, className, text) => {
  const node = document.createElement(tag);
  node.className = className;
  if (text != null) node.textContent = text;
  return node;
};
const clock = (ms) => {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

export function tagGame(net, triton) {
  const settings = triton.settings;
  const prompt = element("button", "tag-prompt glass");
  prompt.type = "button";
  const promptKey = element("kbd", "", "T");
  const promptText = element("span");
  prompt.append(promptKey, promptText);

  const ask = element("div", "tag-ask glass");
  const askTitle = element("b");
  const askSub = element("small");
  const askActions = element("div", "tag-ask__actions");
  const accept = element("button", "btn solid", "ACCEPT");
  const decline = element("button", "btn", "NOT NOW");
  const askBar = element("div", "tag-ask__bar");
  askActions.append(accept, decline);
  ask.append(askTitle, askSub, askActions, askBar);

  const hud = element("div", "tag-hud");
  const hudTitle = element("b");
  const hudTime = element("span");
  const hudHelp = element("small");
  const leave = element("button", "tag-leave", "LEAVE GAME");
  const holdBar = element("div", "tag-hold");
  hud.append(hudTitle, hudTime, hudHelp, holdBar, leave);

  const flash = element("div", "tag-flash");
  const flashTitle = element("b");
  const flashSub = element("span");
  flash.append(flashTitle, flashSub);
  const marks = element("div", "tag-marks");
  const board = element("div", "tag-board glass");
  const boardTitle = element("h2", "", "TAG OVER");
  const boardSub = element("p", "", "Least time spent “it” wins");
  const boardList = element("ol");
  const done = element("button", "btn solid", "DONE");
  board.append(boardTitle, boardSub, boardList, done);
  document.body.append(prompt, ask, hud, flash, marks, board);

  let invite = null,
    game = null,
    target = null,
    previousFun = null;
  let holdSince = 0,
    boardUntil = 0;
  const sent = new Map();
  const markerNodes = new Map();
  const projected = new THREE.Vector3();
  const keyCode = () => settings.code?.("tag") ?? "KeyT";
  const keyLabel = () => settings.label?.("tag") ?? "T";
  const nameOf = (id) =>
    id === net.id
      ? "You"
      : game?.players.find((p) => p.id === id)?.name ||
        net.others.get(id)?.group.userData.name ||
        "Someone";

  function say(title, detail = "") {
    flashTitle.textContent = title;
    flashSub.textContent = detail;
    flash.classList.remove("show");
    void flash.offsetWidth;
    flash.classList.add("show");
  }
  function clearMarks() {
    for (const node of markerNodes.values()) node.remove();
    markerNodes.clear();
  }
  function closeBoard() {
    board.classList.remove("on");
    boardUntil = 0;
  }
  function end(message = {}) {
    const wasPlaying = !!game;
    game = null;
    hud.classList.remove("on");
    clearMarks();
    if (previousFun !== null) {
      settings.on = previousFun;
      previousFun = null;
    }
    if (!wasPlaying) return;
    if (
      message.left ||
      !Array.isArray(message.results) ||
      !message.results.length
    ) {
      say("YOU LEFT THE GAME");
      return;
    }
    boardList.replaceChildren();
    message.results.forEach((result, index) => {
      const row = element("li", result.id === net.id ? "me" : "");
      row.append(
        element("span", "", String(index + 1)),
        element(
          "span",
          "",
          result.id === net.id
            ? "You"
            : String(result.name || "Guest").slice(0, 24),
        ),
        element("span", "", `${(Math.max(0, result.ms) / 1000).toFixed(1)} s`),
      );
      boardList.append(row);
    });
    boardTitle.textContent =
      message.results[0]?.id === net.id ? "YOU WIN" : "TAG OVER";
    board.classList.add("on");
    boardUntil = performance.now() + 12_000;
  }

  net.on("tagask", (message) => {
    if (!document.body.classList.contains("in-game")) return;
    invite = {
      from: message.from,
      name: String(message.name || "Someone").slice(0, 24),
      fun: !!message.fun,
      n: message.n || 1,
      until: performance.now() + ASK_MS,
    };
    askTitle.textContent =
      invite.n > 1
        ? `${invite.name} invites you to their tag game`
        : `${invite.name} challenges you to tag`;
    askSub.textContent = `${invite.fun ? "Fun mode" : "Regular moves"} · 3 minutes · least time “it” wins`;
    ask.classList.add("on");
  });
  net.on("tagsent", (message) =>
    say("CHALLENGE SENT", `Waiting for ${nameOf(message.to)}`),
  );
  net.on("tagno", (message) => say("NOT NOW", `${nameOf(message.id)} passed`));
  net.on("tag", (message) => {
    const state = message.game;
    if (!state || !Array.isArray(state.players)) return;
    const now = performance.now(),
      fresh = !game || game.id !== state.id;
    game = {
      id: state.id,
      fun: !!state.fun,
      it: state.it,
      players: state.players.map((player) => ({
        id: player.id,
        name: String(player.name || "Guest").slice(0, 24),
      })),
      start: now + state.start,
      end: now + state.left,
      immune: now + state.immune,
    };
    if (fresh) {
      invite = null;
      ask.classList.remove("on");
      closeBoard();
      previousFun = settings.on;
      if (settings.on !== game.fun) settings.on = game.fun;
      say(
        game.it === net.id ? "YOU'RE IT" : `${nameOf(game.it)} IS IT`,
        state.start > 0 ? "COUNT TO FIVE, THEN CHASE" : "RUN!",
      );
    }
  });
  net.on("tagged", (message) => {
    if (!game) return;
    if (message.it === net.id)
      say("YOU'RE IT", `Tagged by ${nameOf(message.by)}`);
    else if (message.by === net.id)
      say("TAGGED!", `${nameOf(message.it)} is it`);
    else say(`${nameOf(message.it)} IS IT`);
  });
  net.on("tagend", end);
  net.on("close", () => {
    end({ left: true });
    invite = null;
    ask.classList.remove("on");
  });

  function challenge(id) {
    if (!net.open) return say("NOT CONNECTED");
    const now = performance.now();
    if (now - (sent.get(id) ?? -Infinity) < 4000) return;
    sent.set(id, now);
    net.send({ type: "tagask", to: id, fun: game?.fun ?? !!settings.on });
  }
  function acceptInvite() {
    if (!invite) return;
    net.send({ type: "tagyes", from: invite.from });
    invite = null;
    ask.classList.remove("on");
  }
  function declineInvite() {
    if (!invite) return;
    net.send({ type: "tagno", from: invite.from });
    invite = null;
    ask.classList.remove("on");
  }
  function leaveGame() {
    if (game) net.send({ type: "tagquit" });
  }
  prompt.addEventListener("click", () => {
    if (target) challenge(target.id);
  });
  accept.addEventListener("click", acceptInvite);
  decline.addEventListener("click", declineInvite);
  leave.addEventListener("click", leaveGame);
  done.addEventListener("click", closeBoard);
  window.addEventListener(
    "keydown",
    (event) => {
      if (
        event.code !== keyCode() ||
        event.repeat ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        triton.title ||
        settings.isOpen ||
        settings.capturing ||
        event.target?.closest?.("input, textarea, select, [contenteditable]")
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (board.classList.contains("on")) return closeBoard();
      if (invite) return acceptInvite();
      if (target && (!game || game.players.length < 8))
        return challenge(target.id);
      if (game) holdSince = performance.now();
    },
    true,
  );
  window.addEventListener(
    "keyup",
    (event) => {
      if (event.code !== keyCode() || !holdSince) return;
      if (performance.now() - holdSince >= HOLD_MS) leaveGame();
      holdSince = 0;
    },
    true,
  );

  function marker(id, position, isIt, distance) {
    let node = markerNodes.get(id);
    if (!node) {
      node = element("div", "tag-mark");
      node.append(
        element("span", "tag-mark__arrow", "⌄"),
        element("span", "tag-mark__label"),
      );
      marks.append(node);
      markerNodes.set(id, node);
    }
    node.classList.toggle("it", isIt);
    node.lastChild.textContent = `${isIt ? "IT · " : ""}${nameOf(id)} · ${Math.round(distance)} m`;
    projected
      .set(position.x, position.y + 2.8, position.z)
      .project(triton.camera);
    const w = innerWidth,
      h = innerHeight,
      behind = projected.z > 1;
    let sx = ((projected.x + 1) * w) / 2,
      sy = ((1 - projected.y) * h) / 2;
    const onScreen =
      !behind && sx > 24 && sx < w - 24 && sy > 64 && sy < h - 48;
    node.classList.toggle("edge", !onScreen);
    if (!onScreen) {
      let dx = sx - w / 2,
        dy = sy - h / 2;
      if (behind) {
        dx = -dx;
        dy = -dy;
      }
      const scale = Math.min(
        (w / 2 - 36) / Math.max(1, Math.abs(dx)),
        (h / 2 - 48) / Math.max(1, Math.abs(dy)),
      );
      sx = w / 2 + dx * scale;
      sy = h / 2 + dy * scale;
    }
    node.style.transform = `translate(${Math.round(sx)}px, ${Math.round(sy)}px) translate(-50%, -50%)`;
  }

  let scanClock = 0;
  triton.onFrame((dt) => {
    const now = performance.now();
    if (invite) {
      const remaining = Math.max(0, (invite.until - now) / ASK_MS);
      askBar.style.transform = `scaleX(${remaining})`;
      if (!remaining) {
        invite = null;
        ask.classList.remove("on");
      }
    }
    if (boardUntil && now >= boardUntil) closeBoard();
    if (holdSince) {
      holdBar.style.transform = `scaleX(${Math.min(1, (now - holdSince) / HOLD_MS)})`;
      if (now - holdSince >= HOLD_MS) {
        holdSince = 0;
        leaveGame();
      }
    } else holdBar.style.transform = "scaleX(0)";
    if (triton.title || !document.body.classList.contains("in-game")) {
      prompt.classList.remove("on");
      return;
    }
    const me = triton.player.pos;
    scanClock += dt;
    if (scanClock > 0.15) {
      scanClock = 0;
      target = null;
      if (net.open && !invite && (!game || game.players.length < 8)) {
        let nearest = ASK_RANGE;
        for (const [id, remote] of net.others) {
          if (!remote.inRange) continue;
          if (game?.players.some((player) => player.id === id)) continue;
          const p = remote.group.position;
          const distance = Math.hypot(p.x - me.x, p.z - me.z);
          if (distance >= nearest) continue;
          projected.set(p.x, p.y + 1, p.z).project(triton.camera);
          if (
            distance > 4 &&
            (projected.z > 1 ||
              Math.abs(projected.x) > 0.9 ||
              Math.abs(projected.y) > 0.95)
          )
            continue;
          nearest = distance;
          target = { id, name: remote.group.userData.name || "Guest" };
        }
      }
      if (target) {
        promptKey.textContent = keyLabel();
        promptText.textContent = game
          ? `Invite ${target.name} to your tag game`
          : `Challenge ${target.name} to tag`;
      }
      prompt.classList.toggle("on", !!target);
    }
    if (!game) {
      hud.classList.remove("on");
      clearMarks();
      return;
    }
    if (now > game.end + 8000) return end({ left: true });
    const started = now >= game.start,
      imIt = game.it === net.id;
    hud.classList.add("on");
    hudTitle.textContent = !started
      ? String(Math.ceil((game.start - now) / 1000))
      : imIt
        ? "YOU'RE IT"
        : "RUN";
    hudTime.textContent = `${imIt ? "Tag someone" : `${nameOf(game.it)} is it`} · ${clock(started ? game.end - now : game.end - game.start)}${now < game.immune ? " · NO TAG-BACKS" : ""}`;
    hudHelp.textContent = `HOLD ${keyLabel()} TO LEAVE · ${game.players.length} PLAYING`;
    const wanted = new Set();
    for (const player of game.players) {
      if (player.id === net.id || (!imIt && player.id !== game.it)) continue;
      const remote = net.others.get(player.id);
      if (!remote) continue;
      wanted.add(player.id);
      marker(
        player.id,
        remote.group.position,
        player.id === game.it,
        Math.hypot(
          remote.group.position.x - me.x,
          remote.group.position.z - me.z,
        ),
      );
    }
    for (const [id, node] of markerNodes)
      if (!wanted.has(id)) {
        node.remove();
        markerNodes.delete(id);
      }
  });
  triton.tag = {
    get state() {
      return { game, invite, target: target?.id || null };
    },
    challenge,
    accept: acceptInvite,
    leave: leaveGame,
  };
}
