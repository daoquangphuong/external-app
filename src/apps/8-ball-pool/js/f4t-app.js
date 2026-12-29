/* eslint-disable */

// ============================================================================
// PART 1: Free4Talk Core Communication Wrapper
// ============================================================================
window.Free4Talk = function Free4Talk() {
  if (!window.parent) {
    throw new Error('Not found parent window');
  }

  const isDEV = window.location.href.indexOf('http://localhost:3456/') === 0;
  const PARENT_ORIGIN = isDEV
    ? 'http://localhost:6969'
    : 'https://www.free4talk.com';

  const COMMAND = {
    ME: 'ME',
    PARTICIPANT_LIST: 'PARTICIPANT_LIST',
    DISPLAY_MODE: 'DISPLAY_MODE',
    READY: 'READY',
    MESSAGE: 'MESSAGE',
  };

  const PROTOCOL = { TCP: 'TCP', UDP: 'UDP' };

  const postMessage = (data = {}) =>
    window.parent.postMessage(data, PARENT_ORIGIN);
  const sendReady = () => postMessage({ cmd: COMMAND.READY });
  const sendMessage = (to, data, { protocol = PROTOCOL.TCP } = {}) => {
    const target = Array.isArray(to) ? to.filter(Boolean).join('|') : to;
    if (!target) return;
    postMessage({
      cmd: COMMAND.MESSAGE,
      protocol,
      to: target,
      data,
    });
  };
  const sendTcpMessage = (to, data) =>
    sendMessage(to, data, { protocol: PROTOCOL.TCP });
  const sendUdpMessage = (to, data) =>
    sendMessage(to, data, { protocol: PROTOCOL.UDP });

  const createClientIframe = (type, id, styleParams = {}) => {
    const params = new window.URLSearchParams({
      type,
      id,
      ...styleParams,
    });
    const $iframe = document.createElement('iframe');
    $iframe.src = `${PARENT_ORIGIN}/external-app-client.html?${params.toString()}`;
    $iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin');
    Object.assign($iframe.style, {
      border: 'none',
      background: 'transparent',
      pointerEvents: 'none',
    });
    return $iframe;
  };

  const handleMessage = event => {
    if (event.source !== window.parent || event.origin !== PARENT_ORIGIN)
      return;
    const message = event.data;
    if (!message || typeof message !== 'object') return;

    const { from, data } = message;
    const eventMap = {
      [COMMAND.ME]: 'free4talk:me',
      [COMMAND.PARTICIPANT_LIST]: 'free4talk:participant-list',
      [COMMAND.DISPLAY_MODE]: 'free4talk:display-mode',
      [COMMAND.READY]: 'free4talk:ready',
      [COMMAND.MESSAGE]: 'free4talk:message',
    };

    if (eventMap[message.cmd]) {
      window.dispatchEvent(
        new window.CustomEvent(eventMap[message.cmd], {
          detail: { from, data },
        })
      );
    }
  };

  window.addEventListener('message', handleMessage);
  return {
    sendReady,
    sendMessage,
    sendTcpMessage,
    sendUdpMessage,
    createClientIframe,
  };
};

// ============================================================================
// PART 2: Direct Low-Latency WebSocket Proxy + Custom Room Lobby
// ============================================================================
(function() {
  const OriginalWebSocket = window.WebSocket;
  const free4Talk = window.Free4Talk();

  // Prevent the game from self-quitting when switching tabs
  try {
    Object.defineProperty(document, 'hidden', {
      get: () => false,
      configurable: true,
    });
    Object.defineProperty(document, 'visibilityState', {
      get: () => 'visible',
      configurable: true,
    });
    window.addEventListener(
      'visibilitychange',
      e => e.stopImmediatePropagation(),
      true
    );
    document.addEventListener(
      'visibilitychange',
      e => e.stopImmediatePropagation(),
      true
    );
    window.addEventListener('blur', e => e.stopImmediatePropagation(), true);
  } catch (e) {}

  // ==========================================================================
  // Mute All Audio (HTML5 Media + Web Audio API) When Minimized
  // ==========================================================================
  let isAppMinimized = false;
  const trackedAudioContexts = new Set();

  // 1. Bắt giữ mọi AudioContext của game (Howler.js / Phaser / PixiJS...)
  const OrigAudioContext = window.AudioContext || window.webkitAudioContext;
  if (OrigAudioContext) {
    const PatchedAudioContext = function(...args) {
      const ctx = new OrigAudioContext(...args);
      trackedAudioContexts.add(ctx);
      if (isAppMinimized && ctx.state === 'running') {
        ctx.suspend().catch(() => {});
      }
      return ctx;
    };
    PatchedAudioContext.prototype = OrigAudioContext.prototype;
    window.AudioContext = PatchedAudioContext;
    if (window.webkitAudioContext) {
      window.webkitAudioContext = PatchedAudioContext;
    }
  }

  // 2. Chặn thẻ <audio>/<video> phát tiếng nếu đang ở chế độ MINIMIZED
  const origMediaPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function(...args) {
    this.muted = isAppMinimized;
    return origMediaPlay.apply(this, args);
  };

  function applyMuteState(muted) {
    isAppMinimized = muted;

    // Tắt/Bật toàn bộ thẻ HTML <audio> và <video> hiện có
    document.querySelectorAll('audio, video').forEach(el => {
      el.muted = muted;
    });

    // Tạm dừng / Tiếp tục toàn bộ Web Audio API contexts
    trackedAudioContexts.forEach(ctx => {
      if (muted && ctx.state === 'running') {
        ctx.suspend().catch(() => {});
      } else if (!muted && ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
    });
  }

  let activeSocket = null;

  const APP_STATE = {
    me: { id: '', role: '' },
    participantList: [],
    isReady: false,
    lobby: {
      seat1: null,
      seat2: null,
      inProgress: false,
      // Default cue stats configuration (scale 0 - 10)
      cueSettings: {
        force: 5, // Max shot power
        aim: 5, // Guideline length (Aim)
        spin: 5, // Cue ball spin
      },
    },
    localMode: 'LOBBY', // 'LOBBY' | 'OFFLINE' | 'PLAYER'
  };

  // Hook directly into Webpack modules to override CueModel stats and recalculate cue physics
  function installCueStatsHook() {
    let webpackRequire = null;

    // 1. Capture Webpack's internal require function via webpackJsonp
    const hijackWebpack = () => {
      if (webpackRequire || !window.webpackJsonp) return;
      try {
        window.webpackJsonp.push([
          ['__f4t_cue_hook__'],
          {
            __f4t_hook_mod__: function(module, exports, __webpack_require__) {
              webpackRequire = __webpack_require__;
            },
          },
          [['__f4t_hook_mod__']],
        ]);
      } catch (e) {}
    };

    // 2. Patch CueStats prototype getters and refresh active cue in match
    const patchInterval = setInterval(() => {
      hijackWebpack();
      if (!webpackRequire) return;

      try {
        // Module '436b' is GameInfo, module 'd170' is ConfigurationModel / CueModel
        const gameInfoMod = webpackRequire('436b');
        const GameInfo = gameInfoMod && gameInfoMod.GameInfo;
        if (!GameInfo) return;

        const info = GameInfo.getInstance();
        const cue = info.playerCue;
        if (!cue || !cue.stats) return;

        const statsProto = Object.getPrototypeOf(cue.stats);
        if (statsProto && !statsProto.__f4tPatched) {
          statsProto.__f4tPatched = true;

          // Override force, aim, and spin getters on CueStats prototype
          ['force', 'aim', 'spin'].forEach(stat => {
            Object.defineProperty(statsProto, stat, {
              get: function() {
                const s = APP_STATE.lobby.cueSettings;
                return s && s[stat] !== undefined ? Number(s[stat]) : 5;
              },
              configurable: true,
            });
          });
        }

        // Force VisualCue to re-apply the updated stats if currently in a match
        const poolCanvas = window.app?.poolGame?.poolCanvas;
        if (poolCanvas && poolCanvas.visualCue && info.playerCue) {
          const curStats = `${APP_STATE.lobby.cueSettings.force}_${
            APP_STATE.lobby.cueSettings.aim
          }_${APP_STATE.lobby.cueSettings.spin}`;
          if (poolCanvas.visualCue.__lastAppliedStats !== curStats) {
            poolCanvas.visualCue.__lastAppliedStats = curStats;
            poolCanvas.visualCue.setCue(info.playerCue);
          }
        }
      } catch (e) {}
    }, 300);
  }
  installCueStatsHook();

  // Merge Myself (ME) + Participant List without duplicates
  function getAllRoomUsers() {
    const map = new Map();
    if (APP_STATE.me && APP_STATE.me.id) {
      map.set(String(APP_STATE.me.id), {
        id: String(APP_STATE.me.id),
        role: APP_STATE.me.role || 'GUEST',
      });
    }
    (APP_STATE.participantList || []).forEach(p => {
      if (p && p.id) {
        const pid = String(p.id);
        if (!map.has(pid)) {
          map.set(pid, { id: pid, role: p.role || 'GUEST' });
        }
      }
    });
    return Array.from(map.values());
  }

  const getOtherIds = () =>
    getAllRoomUsers()
      .map(p => p.id)
      .filter(id => id && id !== String(APP_STATE.me.id || ''));

  const getOwnerId = () => {
    const owner = getAllRoomUsers().find(p => p.role === 'OWNER');
    return owner ? owner.id : '';
  };

  function launchGameMode(mode) {
    const selector =
      mode === 'OFFLINE'
        ? 'li[data-test="play-quickfire"]'
        : 'li[data-test="play-8ball"]';

    const tryClick = (attempts = 0) => {
      const li = document.querySelector(selector);
      if (!li) {
        if (attempts < 25) setTimeout(() => tryClick(attempts + 1), 250);
        return;
      }
      const wrapper = li.querySelector('.button-wrapper');
      if (wrapper) wrapper.click();
      li.click();
    };
    tryClick();
  }

  // ==========================================================================
  // Lobby UI Manager
  // ==========================================================================
  const LobbyUI = {
    init() {
      if (document.getElementById('f4t-custom-lobby')) return;

      const style = document.createElement('style');
      style.textContent = `
        #f4t-custom-lobby {
          position: fixed; inset: 0; z-index: 2147483640;
          background: radial-gradient(circle at top, #1b3b2b 0%, #0d1f16 100%);
          color: #fff; font-family: system-ui, -apple-system, sans-serif;
          display: flex; flex-direction: column; padding: 16px; box-sizing: border-box;
          overflow-y: auto;
        }
        .f4t-header {
          display: flex; justify-content: space-between; align-items: center;
          border-bottom: 1px solid rgba(255,255,255,0.12); padding-bottom: 12px; margin-bottom: 16px;
        }
        .f4t-title { font-size: 18px; font-weight: 700; color: #ffd166; margin: 0; }
        .f4t-btn {
          border: none; border-radius: 8px; padding: 8px 14px; font-weight: 600;
          cursor: pointer; font-size: 13px; transition: opacity 0.15s;
        }
        .f4t-btn:disabled { opacity: 0.45; cursor: not-allowed; }
        .f4t-btn-offline { background: #3a86ff; color: #fff; }
        .f4t-btn-sit { background: #06d6a0; color: #082018; width: 100%; }
        .f4t-btn-leave { background: #ef476f; color: #fff; width: 100%; }
        .f4t-btn-start {
          background: linear-gradient(135deg, #ffd166, #f77f00); color: #1a1200;
          font-size: 15px; padding: 12px 24px; width: 100%; margin-top: 12px;
        }
        .f4t-arena {
          display: grid; grid-template-columns: 1fr auto 1fr; gap: 12px; align-items: center;
          background: rgba(0,0,0,0.28); border-radius: 12px; padding: 16px; margin-bottom: 16px;
        }
        .f4t-seat {
          background: rgba(255,255,255,0.06); border: 1px dashed rgba(255,255,255,0.25);
          border-radius: 10px; padding: 12px; display: flex; flex-direction: column;
          align-items: center; gap: 8px; min-height: 120px; justify-content: center;
        }
        .f4t-seat.occupied { border-style: solid; border-color: #06d6a0; }
        .f4t-vs { font-weight: 800; font-size: 18px; color: #ffd166; }
        .f4t-avatar-box { width: 52px; height: 52px; border-radius: 50%; overflow: hidden; background: rgba(255,255,255,0.1); }
        .f4t-name-box { width: 100%; height: 22px; }
        .f4t-list-section { flex: 1; background: rgba(0,0,0,0.2); border-radius: 10px; padding: 12px; }
        .f4t-list-title { font-size: 13px; text-transform: uppercase; letter-spacing: 0.5px; color: #a8dadc; margin: 0 0 10px 0; }
        .f4t-player-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(165px, 1fr)); gap: 8px; }
        .f4t-player-chip {
          display: flex; align-items: center; gap: 8px; background: rgba(255,255,255,0.07);
          padding: 6px 10px; border-radius: 8px;
        }
        .f4t-player-chip.is-me { border: 1px solid rgba(255, 209, 102, 0.45); }
        .f4t-chip-avatar { width: 32px; height: 32px; border-radius: 50%; overflow: hidden; flex-shrink: 0; }
        .f4t-chip-name { flex: 1; height: 20px; overflow: hidden; }
        .f4t-badge { font-size: 10px; padding: 2px 6px; border-radius: 4px; background: #ffd166; color: #000; font-weight: 700; flex-shrink: 0; }
        #f4t-floating-controls {
          position: fixed; bottom: 10px; left: 50%; transform: translateX(-50%);
          z-index: 2147483645; display: none; gap: 8px; align-items: center;
          background: rgba(0,0,0,0.8); padding: 6px 12px; border-radius: 20px;
          color: #fff; font-size: 12px; font-family: system-ui, sans-serif;
        }
        .f4t-settings-box {
          background: rgba(0, 0, 0, 0.28);
          border-radius: 10px;
          padding: 12px 16px;
          margin-bottom: 14px;
        }
        .f4t-setting-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          margin-bottom: 8px;
          font-size: 13px;
        }
        .f4t-setting-row:last-child { margin-bottom: 0; }
        .f4t-setting-row label { width: 130px; color: #e0fbfc; font-weight: 600; }
        .f4t-setting-row input[type="range"] { flex: 1; accent-color: #ffd166; cursor: pointer; }
        .f4t-setting-row span { width: 28px; text-align: right; font-weight: 700; color: #ffd166; }
      `;
      document.head.appendChild(style);

      const lobby = document.createElement('div');
      lobby.id = 'f4t-custom-lobby';
      lobby.innerHTML = `
        <div class="f4t-header">
          <h2 class="f4t-title">🎱 8 Ball Pool Room</h2>
          <button id="f4t-btn-play-offline" class="f4t-btn f4t-btn-offline">Play Offline (Quick Fire)</button>
        </div>

        <div class="f4t-arena">
          <div id="f4t-seat-1" class="f4t-seat"></div>
          <div class="f4t-vs">VS</div>
          <div id="f4t-seat-2" class="f4t-seat"></div>
        </div>

        <div id="f4t-owner-controls"></div>

        <div class="f4t-settings-box">
          <h3 class="f4t-list-title">⚙️ Cue Settings (Host Controls)</h3>
          <div class="f4t-setting-row">
            <label>Max Power (Force)</label>
            <input id="f4t-set-force" type="range" min="0" max="10" step="1" value="5" />
            <span id="f4t-val-force">5</span>
          </div>
          <div class="f4t-setting-row">
            <label>Guideline (Aim)</label>
            <input id="f4t-set-aim" type="range" min="0" max="10" step="1" value="5" />
            <span id="f4t-val-aim">5</span>
          </div>
          <div class="f4t-setting-row">
            <label>Cue Spin</label>
            <input id="f4t-set-spin" type="range" min="0" max="10" step="1" value="5" />
            <span id="f4t-val-spin">5</span>
          </div>
        </div>

        <div class="f4t-list-section">
          <h3 class="f4t-list-title">Players in Room (<span id="f4t-room-count">0</span>)</h3>
          <div id="f4t-participant-grid" class="f4t-player-grid"></div>
        </div>
      `;
      document.body.appendChild(lobby);

      const floatingBar = document.createElement('div');
      floatingBar.id = 'f4t-floating-controls';
      floatingBar.innerHTML = `
        <span id="f4t-mode-label">Offline Mode (Quick Fire)</span>
        <button id="f4t-btn-back-lobby" class="f4t-btn f4t-btn-leave" style="width:auto;padding:4px 10px;">Back to Lobby</button>
      `;
      document.body.appendChild(floatingBar);

      document
        .getElementById('f4t-btn-play-offline')
        .addEventListener('click', () => {
          APP_STATE.localMode = 'OFFLINE';
          this.hideLobby();
          this.showFloatingBar('Offline Mode (Quick Fire)');
          launchGameMode('OFFLINE');
        });

      document
        .getElementById('f4t-btn-back-lobby')
        .addEventListener('click', () => {
          window.location.reload();
        });

      this.render();
    },

    showLobby() {
      const el = document.getElementById('f4t-custom-lobby');
      if (el) el.style.display = 'flex';
      this.render();
    },

    hideLobby() {
      const el = document.getElementById('f4t-custom-lobby');
      if (el) el.style.display = 'none';
    },

    showFloatingBar(labelText) {
      const bar = document.getElementById('f4t-floating-controls');
      const label = document.getElementById('f4t-mode-label');
      if (label) label.textContent = labelText;
      if (bar) bar.style.display = 'flex';
    },

    hideFloatingBar() {
      const bar = document.getElementById('f4t-floating-controls');
      if (bar) bar.style.display = 'none';
    },

    renderSeat(seatNum, occupantId) {
      const seatEl = document.getElementById(`f4t-seat-${seatNum}`);
      if (!seatEl) return;
      seatEl.innerHTML = '';

      const myId = String(APP_STATE.me.id || '');
      const occId = occupantId ? String(occupantId) : null;
      const isMe = occId && occId === myId;
      const amISeatedElsewhere =
        (seatNum === 1 && String(APP_STATE.lobby.seat2 || '') === myId) ||
        (seatNum === 2 && String(APP_STATE.lobby.seat1 || '') === myId);

      if (occId) {
        seatEl.classList.add('occupied');
        const avBox = document.createElement('div');
        avBox.className = 'f4t-avatar-box';
        avBox.appendChild(
          free4Talk.createClientIframe('avatar', occId, {
            width: '52px',
            height: '52px',
          })
        );

        const nameBox = document.createElement('div');
        nameBox.className = 'f4t-name-box';
        const nameIframe = free4Talk.createClientIframe('name', occId, {
          fontSize: '14px',
          fontWeight: 'bold',
          color: '#ffffff',
          textAlign: 'center',
        });
        nameIframe.style.width = '100%';
        nameBox.appendChild(nameIframe);

        seatEl.append(avBox, nameBox);

        if (isMe && !APP_STATE.lobby.inProgress) {
          const leaveBtn = document.createElement('button');
          leaveBtn.className = 'f4t-btn f4t-btn-leave';
          leaveBtn.textContent = 'Leave Seat';
          leaveBtn.onclick = () =>
            LobbyController.requestSeatAction('LEAVE', seatNum);
          seatEl.appendChild(leaveBtn);
        }
      } else {
        seatEl.classList.remove('occupied');
        const label = document.createElement('div');
        label.style.color = '#a8dadc';
        label.style.fontSize = '14px';
        label.textContent = `Player ${seatNum} (Empty)`;
        seatEl.appendChild(label);

        if (!APP_STATE.lobby.inProgress && !amISeatedElsewhere) {
          const sitBtn = document.createElement('button');
          sitBtn.className = 'f4t-btn f4t-btn-sit';
          sitBtn.textContent = `Sit as Player ${seatNum}`;
          sitBtn.onclick = () =>
            LobbyController.requestSeatAction('SIT', seatNum);
          seatEl.appendChild(sitBtn);
        }
      }
    },

    render() {
      if (APP_STATE.localMode !== 'LOBBY') return;
      if (!document.getElementById('f4t-custom-lobby')) return;

      this.renderSeat(1, APP_STATE.lobby.seat1);
      this.renderSeat(2, APP_STATE.lobby.seat2);

      const ownerBox = document.getElementById('f4t-owner-controls');
      if (ownerBox) {
        ownerBox.innerHTML = '';
        const bothSeated = Boolean(
          APP_STATE.lobby.seat1 && APP_STATE.lobby.seat2
        );

        if (APP_STATE.me.role === 'OWNER') {
          const startBtn = document.createElement('button');
          startBtn.className = 'f4t-btn f4t-btn-start';
          startBtn.disabled = !bothSeated || APP_STATE.lobby.inProgress;
          startBtn.textContent = APP_STATE.lobby.inProgress
            ? 'Match In Progress...'
            : bothSeated
            ? 'Start 8 Ball Pool Match'
            : 'Waiting for 2 Players to Sit...';
          startBtn.onclick = () => LobbyController.ownerStartMatch();
          ownerBox.appendChild(startBtn);
        } else {
          const status = document.createElement('div');
          status.style.textAlign = 'center';
          status.style.margin = '8px 0 14px';
          status.style.color = '#ffd166';
          status.style.fontSize = '13px';
          status.textContent = APP_STATE.lobby.inProgress
            ? 'A match is currently in progress between Player 1 & Player 2...'
            : bothSeated
            ? 'Waiting for Room Owner to start the game...'
            : 'Pick a seat or play Offline while waiting.';
          ownerBox.appendChild(status);
        }
      }

      // Sync Cue Settings sliders with room state
      const settings = APP_STATE.lobby.cueSettings || {
        force: 5,
        aim: 5,
        spin: 5,
      };
      const isOwner = APP_STATE.me.role === 'OWNER';
      ['force', 'aim', 'spin'].forEach(stat => {
        const input = document.getElementById(`f4t-set-${stat}`);
        const valEl = document.getElementById(`f4t-val-${stat}`);
        if (input && valEl) {
          input.value = String(settings[stat]);
          valEl.textContent = String(settings[stat]);
          input.disabled = !isOwner || APP_STATE.lobby.inProgress;
        }
      });

      // Render Myself + All Participants
      const allUsers = getAllRoomUsers();
      const grid = document.getElementById('f4t-participant-grid');
      const countEl = document.getElementById('f4t-room-count');
      if (countEl) countEl.textContent = String(allUsers.length);

      if (grid) {
        grid.innerHTML = '';
        const myId = String(APP_STATE.me.id || '');
        allUsers.forEach(p => {
          const isMe = p.id === myId;
          const chip = document.createElement('div');
          chip.className = isMe ? 'f4t-player-chip is-me' : 'f4t-player-chip';

          const av = document.createElement('div');
          av.className = 'f4t-chip-avatar';
          av.appendChild(
            free4Talk.createClientIframe('avatar', p.id, {
              width: '32px',
              height: '32px',
            })
          );

          const nm = document.createElement('div');
          nm.className = 'f4t-chip-name';
          nm.appendChild(
            free4Talk.createClientIframe('name', p.id, {
              fontSize: '13px',
              color: '#ffffff',
              textAlign: 'left',
            })
          );

          chip.append(av, nm);

          const tags = [];
          if (isMe) tags.push('YOU');
          if (p.id === String(APP_STATE.lobby.seat1 || '')) tags.push('P1');
          else if (p.id === String(APP_STATE.lobby.seat2 || ''))
            tags.push('P2');
          else if (p.role === 'OWNER') tags.push('HOST');

          if (tags.length > 0) {
            const badge = document.createElement('span');
            badge.className = 'f4t-badge';
            badge.textContent = tags.join(' • ');
            chip.appendChild(badge);
          }

          grid.appendChild(chip);
        });
      }
    },
  };

  // ==========================================================================
  // Lobby State & Synchronization Controller
  // ==========================================================================
  const LobbyController = {
    broadcastLobbyState(targetIds = null) {
      if (APP_STATE.me.role !== 'OWNER') return;
      const targets = targetIds || getOtherIds();
      if (targets.length > 0) {
        free4Talk.sendTcpMessage(targets, {
          _lobbySync: true,
          lobby: APP_STATE.lobby,
        });
      }
    },

    requestSeatAction(action, seatNum) {
      const myId = String(APP_STATE.me.id || '');
      if (!myId) return;
      if (APP_STATE.me.role === 'OWNER') {
        this.applySeatAction(myId, action, seatNum);
      } else {
        const ownerId = getOwnerId();
        if (ownerId) {
          free4Talk.sendTcpMessage(ownerId, {
            _lobbySeatReq: true,
            action,
            seatNum,
          });
        }
      }
    },

    applySeatAction(playerId, action, seatNum) {
      if (APP_STATE.me.role !== 'OWNER' || APP_STATE.lobby.inProgress) return;
      const pid = String(playerId);
      const key = seatNum === 1 ? 'seat1' : 'seat2';

      if (action === 'SIT') {
        if (APP_STATE.lobby.seat1 === pid || APP_STATE.lobby.seat2 === pid)
          return;
        if (!APP_STATE.lobby[key]) {
          APP_STATE.lobby[key] = pid;
        }
      } else if (action === 'LEAVE') {
        if (APP_STATE.lobby[key] === pid) {
          APP_STATE.lobby[key] = null;
        }
      }

      LobbyUI.render();
      this.broadcastLobbyState();
    },

    onParticipantsUpdated() {
      if (!APP_STATE.isReady) return;

      if (APP_STATE.me.role === 'OWNER') {
        const validIds = new Set(getAllRoomUsers().map(p => p.id));
        const myId = String(APP_STATE.me.id || '');
        let seatVacated = false;

        // Never auto-evict OWNER itself; only clear seats if a Guest actually left the room
        if (
          APP_STATE.lobby.seat1 &&
          APP_STATE.lobby.seat1 !== myId &&
          !validIds.has(APP_STATE.lobby.seat1)
        ) {
          APP_STATE.lobby.seat1 = null;
          seatVacated = true;
        }
        if (
          APP_STATE.lobby.seat2 &&
          APP_STATE.lobby.seat2 !== myId &&
          !validIds.has(APP_STATE.lobby.seat2)
        ) {
          APP_STATE.lobby.seat2 = null;
          seatVacated = true;
        }

        if (seatVacated && APP_STATE.lobby.inProgress) {
          APP_STATE.lobby.inProgress = false;
          const others = getOtherIds();
          if (others.length > 0) {
            free4Talk.sendTcpMessage(others, { _lobbyAbortMatch: true });
          }
          if (APP_STATE.localMode === 'PLAYER') {
            setTimeout(() => window.location.reload(), 600);
            return;
          }
        }

        this.broadcastLobbyState();
      }

      if (APP_STATE.localMode === 'LOBBY') {
        LobbyUI.render();
      }
    },

    ownerStartMatch() {
      if (APP_STATE.me.role !== 'OWNER') return;
      const { seat1, seat2 } = APP_STATE.lobby;
      if (!seat1 || !seat2) return;

      APP_STATE.lobby.inProgress = true;
      const others = getOtherIds();
      if (others.length > 0) {
        free4Talk.sendTcpMessage(others, {
          _lobbyStartMatch: true,
          seat1,
          seat2,
        });
      }
      this.handleMatchStart(seat1, seat2);
    },

    handleMatchStart(seat1, seat2) {
      APP_STATE.lobby.seat1 = String(seat1);
      APP_STATE.lobby.seat2 = String(seat2);
      APP_STATE.lobby.inProgress = true;

      const myId = String(APP_STATE.me.id || '');
      if (myId === APP_STATE.lobby.seat1 || myId === APP_STATE.lobby.seat2) {
        APP_STATE.localMode = 'PLAYER';
        LobbyUI.hideLobby();
        LobbyUI.hideFloatingBar();

        const oppId =
          myId === APP_STATE.lobby.seat1
            ? APP_STATE.lobby.seat2
            : APP_STATE.lobby.seat1;
        if (activeSocket) {
          activeSocket.configureMatchParticipants(
            APP_STATE.lobby.seat1,
            APP_STATE.lobby.seat2,
            oppId
          );
        }
        launchGameMode('ONLINE');
      } else if (APP_STATE.localMode === 'LOBBY') {
        LobbyUI.render();
      }
    },
  };

  // ==========================================================================
  // Free4Talk Event Listeners
  // ==========================================================================
  window.addEventListener('free4talk:me', e => {
    APP_STATE.me = e.detail.data || { id: '', role: '' };
    if (APP_STATE.me.id) APP_STATE.me.id = String(APP_STATE.me.id);
    if (APP_STATE.localMode === 'LOBBY') LobbyUI.render();
  });

  window.addEventListener('free4talk:participant-list', e => {
    APP_STATE.participantList = e.detail.data || [];
    LobbyController.onParticipantsUpdated();
    if (activeSocket) {
      activeSocket._checkOpponentStillInRoom();
    }
  });

  window.addEventListener('free4talk:display-mode', e => {
    const mode = e.detail && e.detail.data;
    applyMuteState(mode === 'MINIMIZED');
  });

  window.addEventListener('free4talk:ready', () => {
    APP_STATE.isReady = true;
    LobbyUI.init();
    ['force', 'aim', 'spin'].forEach(stat => {
      const input = document.getElementById(`f4t-set-${stat}`);
      if (!input) return;
      input.addEventListener('input', e => {
        if (APP_STATE.me.role !== 'OWNER') return;
        const val = Number(e.target.value);
        APP_STATE.lobby.cueSettings[stat] = val;
        document.getElementById(`f4t-val-${stat}`).textContent = String(val);
        LobbyController.broadcastLobbyState();
      });
    });
    if (APP_STATE.me.role !== 'OWNER') {
      const ownerId = getOwnerId();
      if (ownerId) {
        free4Talk.sendTcpMessage(ownerId, { _lobbySyncRequest: true });
      }
    }
    if (activeSocket) {
      setTimeout(() => activeSocket._openConnection(), 0);
    }
  });

  window.addEventListener('free4talk:message', e => {
    const { from, data } = e.detail;
    if (!data || typeof data !== 'object') return;

    if (data._lobbySeatReq && APP_STATE.me.role === 'OWNER') {
      LobbyController.applySeatAction(from, data.action, data.seatNum);
      return;
    }
    if (data._lobbySyncRequest && APP_STATE.me.role === 'OWNER') {
      LobbyController.broadcastLobbyState([from]);
      return;
    }
    if (data._lobbySync && data.lobby) {
      APP_STATE.lobby = data.lobby;
      if (APP_STATE.localMode === 'LOBBY') {
        LobbyUI.render();
      }
      return;
    }
    if (data._lobbyStartMatch) {
      LobbyController.handleMatchStart(data.seat1, data.seat2);
      return;
    }
    if (data._lobbyAbortMatch) {
      if (APP_STATE.localMode === 'PLAYER') {
        window.location.reload();
      } else {
        APP_STATE.lobby.inProgress = false;
        if (APP_STATE.localMode === 'LOBBY') LobbyUI.render();
      }
      return;
    }

    if (activeSocket) {
      activeSocket._handleIncomingF4TMessage(from, data);
    }
  });

  // ==========================================================================
  // Direct Low-Latency WebSocket Proxy (1v1 Matchmaking & Gameplay Sync)
  // ==========================================================================
  class F4TWebSocketProxy extends window.EventTarget {
    constructor(url) {
      super();
      this.url = url;
      this.protocol = '';
      this.extensions = '';
      this.bufferedAmount = 0;
      this.binaryType = 'blob';
      this.readyState = OriginalWebSocket.CONNECTING;

      this.onopen = null;
      this.onmessage = null;
      this.onclose = null;
      this.onerror = null;

      this.isSearching = false;
      this.currentQueue = 'alfa';
      this.myGamePlayerId = null;

      this.seat1F4tId = null;
      this.seat2F4tId = null;
      this.opponentF4tId = null;
      this.opponentGamePlayerId = null;

      activeSocket = this;
      if (APP_STATE.isReady) {
        setTimeout(() => this._openConnection(), 0);
      }
    }

    configureMatchParticipants(seat1Id, seat2Id, opponentF4tId) {
      this.seat1F4tId = String(seat1Id);
      this.seat2F4tId = String(seat2Id);
      this.opponentF4tId = String(opponentF4tId);
      this.opponentGamePlayerId = null;
    }

    _openConnection() {
      if (this.readyState !== OriginalWebSocket.CONNECTING) return;
      this.readyState = OriginalWebSocket.OPEN;
      const ev = new window.Event('open');
      if (typeof this.onopen === 'function') this.onopen(ev);
      this.dispatchEvent(ev);
    }

    _emitToGame(obj) {
      if (this.readyState !== OriginalWebSocket.OPEN) return;
      const ev = new window.MessageEvent('message', {
        data: JSON.stringify(obj),
      });
      if (typeof this.onmessage === 'function') this.onmessage(ev);
      this.dispatchEvent(ev);
    }

    _checkOpponentStillInRoom() {
      if (APP_STATE.localMode !== 'PLAYER' || !this.opponentF4tId) return;
      const stillHere = getAllRoomUsers().some(
        p => p.id === this.opponentF4tId
      );
      if (!stillHere) {
        this.opponentF4tId = null;
        this.opponentGamePlayerId = null;
        this._removeF4TPlayerOverlays();
        setTimeout(() => window.location.reload(), 600);
      }
    }

    send(rawData) {
      let data;
      try {
        data = JSON.parse(rawData);
      } catch {
        return;
      }

      if (data.type === 'login') {
        this.myGamePlayerId = data.player_id;
        setTimeout(() => this._emitToGame({ type: 'login_success' }), 50);
      } else if (data.type === 'start_matchmaking') {
        this.isSearching = true;
        this.currentQueue = data.queue || 'alfa';
        this.opponentGamePlayerId = null;
        this._removeF4TPlayerOverlays();
        this._tryMatchmaking();
      } else if (data.type === 'post') {
        if (APP_STATE.localMode !== 'PLAYER' || !this.opponentF4tId) return;

        // Forward every game packet directly (including real 'ok' ACKs)
        const payload = { id: data.id, payload: data.payload };
        if (data.id === 'REALTIME_CUE_UPDATE') {
          free4Talk.sendUdpMessage(this.opponentF4tId, payload);
        } else {
          free4Talk.sendTcpMessage(this.opponentF4tId, payload);
        }
      }
    }

    _tryMatchmaking() {
      if (
        !this.isSearching ||
        !APP_STATE.me.id ||
        !this.myGamePlayerId ||
        !this.opponentF4tId
      )
        return;

      free4Talk.sendTcpMessage(this.opponentF4tId, {
        _proxyHandshake: true,
        gamePlayerId: this.myGamePlayerId,
      });
    }

    _completeMatchmaking(oppF4tId, oppGameId) {
      if (!this.isSearching) return;
      this.isSearching = false;
      this.opponentF4tId = String(oppF4tId);
      this.opponentGamePlayerId = oppGameId;

      this._emitToGame({
        type: 'matchmaking_success',
        queue: this.currentQueue,
        opponent_player_id: oppGameId,
      });

      const myId = String(APP_STATE.me.id || '');
      const leftF4tId =
        myId === this.seat1F4tId ? this.seat1F4tId : this.seat2F4tId;
      const rightF4tId =
        myId === this.seat1F4tId ? this.seat2F4tId : this.seat1F4tId;
      this._renderF4TPlayerOverlays(leftF4tId, rightF4tId);
    }

    _handleIncomingF4TMessage(fromId, data) {
      if (!data) return;

      if (data._proxyHandshake) {
        if (this.isSearching && String(fromId) === this.opponentF4tId) {
          free4Talk.sendTcpMessage(fromId, {
            _proxyHandshake: true,
            gamePlayerId: this.myGamePlayerId,
          });
          this._completeMatchmaking(String(fromId), data.gamePlayerId);
        }
        return;
      }

      if (String(fromId) !== this.opponentF4tId) return;
      if (!data.id || !this.opponentGamePlayerId) return;

      this._emitToGame({
        type: 'post',
        id: data.id,
        payload: data.payload,
        sender_id: this.opponentGamePlayerId,
      });
    }

    _renderF4TPlayerOverlays(leftParticipantId, rightParticipantId) {
      if (!leftParticipantId || !rightParticipantId) return;
      this._removeF4TPlayerOverlays();

      const container = document.createElement('div');
      container.id = 'f4t-hud-overlay';
      Object.assign(container.style, {
        position: 'fixed',
        top: '0',
        left: '0',
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
        zIndex: '2147483647',
      });

      const mountBox = (iframe, styles) => {
        Object.assign(iframe.style, {
          position: 'absolute',
          border: 'none',
          background: 'transparent',
          pointerEvents: 'none',
          ...styles,
        });
        container.appendChild(iframe);
      };

      // Left player
      mountBox(
        free4Talk.createClientIframe('avatar', leftParticipantId, {
          width: '100%',
          height: '100%',
        }),
        {
          top: '10px',
          left: '10px',
          width: '7vw',
          height: '7vw',
          borderRadius: '6px',
        }
      );
      mountBox(
        free4Talk.createClientIframe('name', leftParticipantId, {
          fontSize: '14px',
          fontWeight: 'bold',
          color: '#ffffff',
          textAlign: 'left',
        }),
        { top: '10px', left: '9vw', width: '140px', height: '24px' }
      );

      // Right player
      mountBox(
        free4Talk.createClientIframe('avatar', rightParticipantId, {
          width: '100%',
          height: '100%',
        }),
        {
          top: '10px',
          right: '10px',
          width: '7vw',
          height: '7vw',
          borderRadius: '6px',
        }
      );
      mountBox(
        free4Talk.createClientIframe('name', rightParticipantId, {
          fontSize: '14px',
          fontWeight: 'bold',
          color: '#ffffff',
          textAlign: 'right',
        }),
        { top: '10px', right: '9vw', width: '140px', height: '24px' }
      );

      document.body.appendChild(container);
    }

    _removeF4TPlayerOverlays() {
      const existing = document.getElementById('f4t-hud-overlay');
      if (existing) existing.remove();
    }

    close() {
      if (
        this.opponentF4tId &&
        getAllRoomUsers().some(p => p.id === this.opponentF4tId)
      ) {
        return;
      }
      this._removeF4TPlayerOverlays();
      this.readyState = OriginalWebSocket.CLOSED;
      const ev = new window.CloseEvent('close');
      if (typeof this.onclose === 'function') this.onclose(ev);
      this.dispatchEvent(ev);
    }
  }

  F4TWebSocketProxy.CONNECTING = OriginalWebSocket.CONNECTING;
  F4TWebSocketProxy.OPEN = OriginalWebSocket.OPEN;
  F4TWebSocketProxy.CLOSING = OriginalWebSocket.CLOSING;
  F4TWebSocketProxy.CLOSED = OriginalWebSocket.CLOSED;
  window.WebSocket = F4TWebSocketProxy;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => LobbyUI.init());
  } else {
    LobbyUI.init();
  }

  // ==========================================================================
  // Matchmaking & Results Screen Handler: Hide HUD & Inject Free4Talk Profiles
  // ==========================================================================
  function setupResultsScreenObserver() {
    const replaceSlot = (cardEl, participantId, type) => {
      if (!cardEl || !participantId) return;

      // 1. Replace Avatar: div.img_container > div > img.player_avatar
      const avatarImg = cardEl.querySelector('img.player_avatar');
      if (
        avatarImg &&
        !avatarImg.parentElement?.querySelector('iframe[data-f4t-avatar]')
      ) {
        const host = avatarImg.parentElement;
        if (host) {
          const avIframe = free4Talk.createClientIframe(
            'avatar',
            participantId,
            {
              width: '100%',
              height: '100%',
            }
          );
          avIframe.dataset.f4tAvatar = 'true';
          Object.assign(
            avIframe.style,
            type === 'left'
              ? {
                  display: 'block',
                  position: 'absolute',
                  inset: '0',
                  left: '9.1%',
                  top: '11.9%',
                  width: '81.7%',
                  height: '100%',
                }
              : {
                  display: 'block',
                  position: 'absolute',
                  inset: '0',
                  left: '11.1%',
                  top: '6.9%',
                  width: '78.7%',
                  height: '100%',
                }
          );
          if (window.getComputedStyle(host).position === 'static') {
            host.style.position = 'relative';
          }
          avatarImg.style.opacity = '0';
          host.appendChild(avIframe);
        }
      }

      // 2. Replace Name: div.player_name > span
      const nameBox = cardEl.querySelector('div.player_name');
      const nameSpan = cardEl.querySelector('div.player_name > span');
      if (nameBox && !nameBox.querySelector('iframe[data-f4t-name]')) {
        const computed = window.getComputedStyle(nameSpan || nameBox);
        const nameIframe = free4Talk.createClientIframe('name', participantId, {
          fontSize: '15px',
          fontWeight: computed.fontWeight || 'bold',
          color: computed.color || '#ffffff',
          textAlign: 'center',
          whiteSpace: 'nowrap',
          textOverflow: 'ellipsis',
          overflow: 'hidden',
        });
        nameIframe.dataset.f4tName = 'true';
        Object.assign(nameIframe.style, {
          width: '100%',
          height: '24px',
          display: 'block',
        });

        if (nameSpan) nameSpan.style.display = 'none';
        nameBox.appendChild(nameIframe);
      }
    };

    const injectProfiles = () => {
      if (!activeSocket || !activeSocket.opponentF4tId || !APP_STATE.me.id)
        return;

      const container = document.querySelector('.matching_players');
      if (!container) return;

      const myId = String(APP_STATE.me.id);
      const oppId = String(activeSocket.opponentF4tId);

      // Hide top-corner in-game HUD overlay while this screen is active
      activeSocket._removeF4TPlayerOverlays();

      // Match left card (nth-child(1) / .player_avatar--left) & right card (nth-child(3) / .player_avatar--right)
      const leftImg = container.querySelector('.player_avatar--left');
      const rightImg = container.querySelector('.player_avatar--right');

      const leftCard = leftImg
        ? leftImg.closest('.matching_players > div')
        : container.children[0];
      const rightCard = rightImg
        ? rightImg.closest('.matching_players > div')
        : container.children[2];

      replaceSlot(leftCard, myId, 'left');
      replaceSlot(rightCard, oppId, 'right');

      // 1. Hide Rematch permanently via CSS !important so Vue cannot overwrite it
      if (!document.getElementById('f4t-hide-rematch-style')) {
        const hideStyle = document.createElement('style');
        hideStyle.id = 'f4t-hide-rematch-style';
        hideStyle.textContent = `[data-test="rematch"] { display: none !important; }`;
        document.head.appendChild(hideStyle);
      }

      // 2. Hook Continue ([data-test="home"]) to unlock room & return to F4T Lobby
      const continueBtn = document.querySelector('[data-test="home"]');

      if (continueBtn && !continueBtn.dataset.f4tHooked) {
        continueBtn.dataset.f4tHooked = 'true';
        continueBtn.addEventListener(
          'click',
          e => {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();

            const ownerId = getOwnerId();
            if (APP_STATE.me.role === 'OWNER') {
              APP_STATE.lobby.inProgress = false;
              LobbyController.broadcastLobbyState();
            } else if (ownerId) {
              free4Talk.sendTcpMessage(ownerId, { _lobbyMatchFinished: true });
            }

            window.location.reload();
          },
          true
        );
      }
    };

    const observer = new MutationObserver(() => {
      if (document.querySelector('.matching_players')) {
        setTimeout(() => {
          injectProfiles();
        }, 100);
      }
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setupResultsScreenObserver);
  } else {
    setupResultsScreenObserver();
  }

  free4Talk.sendReady();
})();
