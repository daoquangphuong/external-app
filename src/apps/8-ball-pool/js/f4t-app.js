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
  // Mute All Audio (HTML5 Media + Web Audio API + Howler)
  // ==========================================================================
  let isAppMinimized = false;
  const trackedAudioContexts = new Set();

  const shouldMuteAudio = () => isAppMinimized || isUserMuted;

  // Capture all AudioContext instances created by the game
  const OrigAudioContext = window.AudioContext || window.webkitAudioContext;
  if (OrigAudioContext) {
    const PatchedAudioContext = function(...args) {
      const ctx = new OrigAudioContext(...args);
      trackedAudioContexts.add(ctx);
      if (shouldMuteAudio() && ctx.state === 'running') {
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

  // Mute HTML <audio> and <video> elements if muted
  const origMediaPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function(...args) {
    this.muted = shouldMuteAudio();
    return origMediaPlay.apply(this, args);
  };

  function syncAudioMuteState() {
    const muted = shouldMuteAudio();

    if (window.Howler && typeof window.Howler.mute === 'function') {
      window.Howler.mute(muted);
    }

    document.querySelectorAll('audio, video').forEach(el => {
      el.muted = muted;
    });

    trackedAudioContexts.forEach(ctx => {
      if (muted && ctx.state === 'running') {
        ctx.suspend().catch(() => {});
      } else if (!muted && ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
    });
  }

  function applyMuteState(minimized) {
    isAppMinimized = minimized;
    syncAudioMuteState();
  }

  let activeSocket = null;

  const CUE_STORAGE_KEY = 'f4t-8-ball-pool-cue-settings';
  const DEFAULT_CUE_SETTINGS = { force: 5, aim: 5, spin: 5 };
  const CURRENT_SESSION_T =
    new window.URLSearchParams(window.location.search).get('t') || '';

  const loadSavedCueSettings = () => {
    try {
      const raw = window.localStorage.getItem(CUE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        // Only restore settings if the URL session token `t` matches
        if (parsed && parsed.t === CURRENT_SESSION_T && parsed.settings) {
          return { ...DEFAULT_CUE_SETTINGS, ...parsed.settings };
        }
      }
    } catch (e) {}
    return { ...DEFAULT_CUE_SETTINGS };
  };

  const saveCueSettings = settings => {
    try {
      window.localStorage.setItem(
        CUE_STORAGE_KEY,
        JSON.stringify({
          t: CURRENT_SESSION_T,
          settings: { ...DEFAULT_CUE_SETTINGS, ...settings },
        })
      );
    } catch (e) {}
  };

  const MUTE_STORAGE_KEY = 'f4t-8-ball-pool-mute-setting';

  const loadSavedMuteSetting = () => {
    try {
      const raw = window.localStorage.getItem(MUTE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        // Only restore mute state if the URL session token `t` matches
        if (parsed && parsed.t === CURRENT_SESSION_T) {
          return Boolean(parsed.muted);
        }
      }
    } catch (e) {}
    return false;
  };

  const saveMuteSetting = muted => {
    try {
      window.localStorage.setItem(
        MUTE_STORAGE_KEY,
        JSON.stringify({
          t: CURRENT_SESSION_T,
          muted: Boolean(muted),
        })
      );
    } catch (e) {}
  };

  let isUserMuted = loadSavedMuteSetting();

  syncAudioMuteState();

  const APP_STATE = {
    me: { id: '', role: '' },
    participantList: [],
    isReady: false,
    lobby: {
      seat1: null,
      seat2: null,
      inProgress: false,
      cueSettings: loadSavedCueSettings(),
    },
    localMode: 'LOBBY', // 'LOBBY' | 'OFFLINE' | 'PLAYER' | 'SPECTATOR'
  };

  // The game's own GameInfo singleton, captured by the Webpack hook below
  let gameInfo = null;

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
        gameInfo = info;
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

  // ==========================================================================
  // Helper: Get exact screen coordinates (px) for Left & Right HUD players
  // ==========================================================================
  async function getIngameHudPlayerRects() {
    if (!gameInfo) return null;
    const manager = gameInfo.getModeManager && gameInfo.getModeManager();
    const hud = manager && manager.visuals;
    if (!hud) return null;

    // Wait for both avatar promises if they exist on VisualMultiplayerHud
    if (hud._leftAvatar && hud._rightAvatar) {
      await Promise.all([hud._leftAvatar, hud._rightAvatar]);
    }

    // VisualMultiplayerHud stores the player info containers on playerInfoLeft / playerInfoRight
    const leftInfo = hud.playerInfoLeft || hud._playerInfoLeft;
    const rightInfo = hud.playerInfoRight || hud._playerInfoRight;
    if (!leftInfo || !rightInfo || !leftInfo.stage) return null;

    const canvas = leftInfo.stage.canvas;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height || !canvas.width || !canvas.height)
      return null;

    const scaleX = rect.width / canvas.width;
    const scaleY = rect.height / canvas.height;

    const extractPlayerBox = (infoContainer, isRight) => {
      // Find the avatar DisplayObject inside VisualPlayerInfo
      const avObj =
        infoContainer.avatar ||
        infoContainer._avatar ||
        (Array.isArray(infoContainer.children) &&
          infoContainer.children.find(
            c => c && c.getBounds && c.getBounds() && c.getBounds().width > 30
          ));

      if (!avObj || !avObj.getBounds) return null;
      const b = avObj.getBounds();
      if (!b || b.width <= 0 || b.height <= 0) return null;

      // Convert top-left and bottom-right corners to global stage coordinates
      const topLeft = avObj.localToGlobal(b.x, b.y);
      const bottomRight = avObj.localToGlobal(b.x + b.width, b.y + b.height);

      const rawLeft = Math.min(topLeft.x, bottomRight.x);
      const rawTop = Math.min(topLeft.y, bottomRight.y);
      const rawW = Math.abs(bottomRight.x - topLeft.x);
      const rawH = Math.abs(bottomRight.y - topLeft.y);
      if (rawW <= 0 || rawH <= 0) return null;

      // Shrink by 5% overall (2.5% padding on each side) to fit cleanly inside the frame
      const shrinkRatio = 0.05; // Change to 0.05 if you want 5% padding on each side (10% overall)
      const padX = rawW * shrinkRatio;
      const padY = rawH * shrinkRatio;

      // Match the exact full size of the game's avatar without inner shrinking
      const avatarRect = {
        left: rect.left + (rawLeft + padX) * scaleX,
        top: rect.top + (rawTop + padY) * scaleY,
        width: (rawW - padX * 2) * scaleX,
        height: (rawH - padY * 2) * scaleY,
      };

      // Position the player name label 10px away from the avatar toward the center
      const nameWidth = Math.max(120, avatarRect.width * 2.2);
      const nameHeight = 24;
      const gap = 10;

      const nameRect = isRight
        ? {
            left: avatarRect.left - nameWidth - gap,
            top: avatarRect.top + 2,
            width: nameWidth,
            height: nameHeight,
          }
        : {
            left: avatarRect.left + avatarRect.width + gap,
            top: avatarRect.top + 2,
            width: nameWidth,
            height: nameHeight,
          };

      return { avatar: avatarRect, name: nameRect };
    };

    const leftBox = extractPlayerBox(leftInfo, false);
    const rightBox = extractPlayerBox(rightInfo, true);

    return leftBox && rightBox ? { left: leftBox, right: rightBox } : null;
  }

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
  // Lobby UI Manager (Compact Tournament Blue Billiard Table Theme)
  // ==========================================================================
  const LobbyUI = {
    init() {
      if (document.getElementById('f4t-custom-lobby')) return;

      const style = document.createElement('style');
      style.textContent = `
        #f4t-custom-lobby {
          position: fixed; inset: 0; z-index: 2147483640;
          background: radial-gradient(circle at center, #1463a8 0%, #093561 65%, #051d38 100%);
          color: #f0f7ff; font-family: system-ui, -apple-system, sans-serif;
          display: flex; flex-direction: column; padding: 12px 14px; box-sizing: border-box;
          overflow-y: auto; gap: 10px;
        }
        .f4t-header {
          display: flex; justify-content: space-between; align-items: center;
          border-bottom: 1px solid rgba(255,255,255,0.14); padding-bottom: 8px;
        }
        .f4t-title { font-size: 16px; font-weight: 700; color: #ffd166; margin: 0; letter-spacing: 0.3px; }
        .f4t-btn {
          border: none; border-radius: 6px; padding: 6px 12px; font-weight: 600;
          cursor: pointer; font-size: 12px; transition: filter 0.15s, opacity 0.15s;
        }
        .f4t-btn:hover:not(:disabled) { filter: brightness(1.08); }
        .f4t-btn:disabled { opacity: 0.45; cursor: not-allowed; }
        .f4t-btn-offline { background: rgba(255,255,255,0.14); color: #e0f2fe; border: 1px solid rgba(255,255,255,0.2); }
        .f4t-btn-sit { background: #38bdf8; color: #042038; width: 100%; }
        .f4t-btn-leave { background: #f43f5e; color: #fff; width: 100%; }
        .f4t-btn-start {
          background: linear-gradient(135deg, #facc15, #f59e0b); color: #1c1300;
          font-size: 14px; font-weight: 700; padding: 10px 16px; width: 100%;
          box-shadow: 0 2px 8px rgba(0,0,0,0.25);
        }
        .f4t-btn-watch {
          background: #38bdf8; color: #042038;
          font-size: 14px; font-weight: 700; padding: 10px 16px; width: 100%;
        }
        #f4t-spectator-shield { position: fixed; inset: 0; z-index: 2147483641; }
        #f4t-spectator-result {
          position: fixed; inset: 0; z-index: 2147483642;
          display: flex; flex-direction: column; align-items: center; justify-content: center;
          gap: 10px; background: rgba(4, 21, 40, 0.85); color: #ffd166;
          font: 700 20px system-ui, sans-serif;
        }
        #f4t-spectator-result .f4t-avatar-box { width: 80px; height: 80px; }
        #f4t-spectator-result .f4t-name-box { width: 240px; height: 26px; }
        .f4t-arena {
          display: grid; grid-template-columns: 1fr auto 1fr; gap: 10px; align-items: center;
          background: rgba(4, 24, 46, 0.45);
          border: 2px solid rgba(56, 189, 248, 0.25);
          border-radius: 10px; padding: 10px;
          box-shadow: inset 0 0 18px rgba(0, 0, 0, 0.35);
        }
        .f4t-seat {
          background: rgba(255,255,255,0.05); border: 1px dashed rgba(186, 230, 253, 0.3);
          border-radius: 8px; padding: 8px 10px; display: flex; flex-direction: column;
          align-items: center; gap: 6px;
          height: 132px; box-sizing: border-box; justify-content: center;
        }
        .f4t-seat.occupied { border-style: solid; border-color: #38bdf8; background: rgba(14, 116, 144, 0.22); }
        .f4t-vs {
          font-weight: 800; font-size: 14px; color: #facc15;
          background: rgba(0,0,0,0.35); padding: 4px 8px; border-radius: 999px;
        }
        .f4t-avatar-box { width: 46px; height: 46px; border-radius: 50%; overflow: hidden; background: rgba(255,255,255,0.1); flex-shrink: 0; }
        .f4t-name-box { width: 100%; height: 20px; }
        .f4t-list-section {
          flex: 1; background: rgba(4, 24, 46, 0.35); border-radius: 8px; padding: 10px;
          border: 1px solid rgba(255,255,255,0.08);
        }
        .f4t-list-title {
          font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.6px;
          color: #93c5fd; margin: 0 0 8px 0;
        }
        .f4t-player-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 6px; }
        .f4t-player-chip {
          display: flex; align-items: center; gap: 6px; background: rgba(255,255,255,0.07);
          padding: 4px 8px; border-radius: 6px;
        }
        .f4t-player-chip.is-me { border: 1px solid rgba(250, 204, 21, 0.5); background: rgba(250, 204, 21, 0.08); }
        .f4t-chip-avatar { width: 26px; height: 26px; border-radius: 50%; overflow: hidden; flex-shrink: 0; }
        .f4t-chip-name { flex: 1; height: 18px; overflow: hidden; }
        .f4t-badge { font-size: 9px; padding: 1px 5px; border-radius: 4px; background: #facc15; color: #0f172a; font-weight: 700; flex-shrink: 0; }
        #f4t-floating-controls {
          position: fixed; bottom: 10px; left: 50%; transform: translateX(-50%);
          z-index: 2147483645; display: none; gap: 8px; align-items: center;
          background: rgba(5, 29, 56, 0.9); border: 1px solid rgba(56, 189, 248, 0.3);
          padding: 5px 12px; border-radius: 20px;
          color: #fff; font-size: 12px; font-family: system-ui, sans-serif;
        }
        .f4t-settings-box {
          background: rgba(4, 24, 46, 0.38);
          border: 1px solid rgba(255,255,255,0.08);
          border-radius: 8px;
          padding: 8px 10px;
        }
        .f4t-settings-grid {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
        }
        .f4t-setting-item {
          flex: 1 1 140px; /* Minimum width 140px before wrapping to the next line */
          min-width: 140px;
          display: flex;
          flex-direction: column;
          gap: 4px;
          background: rgba(255,255,255,0.04);
          padding: 6px 8px;
          border-radius: 6px;
          box-sizing: border-box;
        }
        .f4t-setting-head {
          display: flex;
          justify-content: space-between;
          align-items: center;
          font-size: 11px;
          color: #dbeafe;
          font-weight: 600;
        }
        .f4t-setting-head span { font-weight: 700; color: #facc15; }
        .f4t-setting-item input[type="range"] { width: 100%; margin: 0; accent-color: #facc15; cursor: pointer; height: 4px; }
      `;
      document.head.appendChild(style);

      const lobby = document.createElement('div');
      lobby.id = 'f4t-custom-lobby';
      lobby.innerHTML = `
        <div class="f4t-header">
          <h2 class="f4t-title">🎱 8 Ball Pool</h2>
          <button id="f4t-btn-play-offline" class="f4t-btn f4t-btn-offline">Play Offline</button>
        </div>

        <div class="f4t-arena">
          <div id="f4t-seat-1" class="f4t-seat"></div>
          <div class="f4t-vs">VS</div>
          <div id="f4t-seat-2" class="f4t-seat"></div>
        </div>

        <div id="f4t-owner-controls"></div>

        <div class="f4t-settings-box">
          <h3 class="f4t-list-title">⚙️ Cue Stats (Host)</h3>
          <div class="f4t-settings-grid">
            <div class="f4t-setting-item">
              <div class="f4t-setting-head"><label>Force</label><span id="f4t-val-force">5</span></div>
              <input id="f4t-set-force" type="range" min="0" max="10" step="1" value="5" />
            </div>
            <div class="f4t-setting-item">
              <div class="f4t-setting-head"><label>Aim</label><span id="f4t-val-aim">5</span></div>
              <input id="f4t-set-aim" type="range" min="0" max="10" step="1" value="5" />
            </div>
            <div class="f4t-setting-item">
              <div class="f4t-setting-head"><label>Spin</label><span id="f4t-val-spin">5</span></div>
              <input id="f4t-set-spin" type="range" min="0" max="10" step="1" value="5" />
            </div>
          </div>
        </div>

        <div class="f4t-list-section">
          <h3 class="f4t-list-title">Room Players (<span id="f4t-room-count">0</span>)</h3>
          <div id="f4t-participant-grid" class="f4t-player-grid"></div>
        </div>
      `;
      document.body.appendChild(lobby);

      const floatingBar = document.createElement('div');
      floatingBar.id = 'f4t-floating-controls';
      floatingBar.innerHTML = `
        <span id="f4t-mode-label">Offline Mode</span>
        <button id="f4t-btn-back-lobby" class="f4t-btn f4t-btn-leave" style="width:auto;padding:3px 10px;">Lobby</button>
      `;
      document.body.appendChild(floatingBar);

      // Bottom-right in-game sound toggle button (hidden while in Lobby)
      const muteBtn = document.createElement('button');
      muteBtn.id = 'f4t-ingame-mute-btn';
      muteBtn.type = 'button';
      muteBtn.title = 'Toggle Sound';
      muteBtn.textContent = isUserMuted ? '🔇' : '🔊';
      Object.assign(muteBtn.style, {
        position: 'fixed',
        right: '12px',
        bottom: '12px',
        width: '38px',
        height: '38px',
        borderRadius: '50%',
        border: '1px solid rgba(56, 189, 248, 0.35)',
        background: 'rgba(5, 29, 56, 0.88)',
        color: '#ffffff',
        fontSize: '18px',
        display: 'none',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'pointer',
        zIndex: '2147483646',
        boxShadow: '0 2px 8px rgba(0, 0, 0, 0.35)',
        padding: '0',
      });
      muteBtn.addEventListener('click', e => {
        e.stopPropagation();
        isUserMuted = !isUserMuted;
        saveMuteSetting(isUserMuted);
        muteBtn.textContent = isUserMuted ? '🔇' : '🔊';
        syncAudioMuteState();
      });
      document.body.appendChild(muteBtn);

      document
        .getElementById('f4t-btn-play-offline')
        .addEventListener('click', () => {
          APP_STATE.localMode = 'OFFLINE';
          this.hideLobby();
          this.showFloatingBar('Offline Mode');
          launchGameMode('OFFLINE');
        });

      document
        .getElementById('f4t-btn-back-lobby')
        .addEventListener('click', () => {
          if (APP_STATE.localMode === 'SPECTATOR') Spectator.leave();
          window.location.reload();
        });

      this.render();
    },

    showLobby() {
      const el = document.getElementById('f4t-custom-lobby');
      if (el) el.style.display = 'flex';
      const muteBtn = document.getElementById('f4t-ingame-mute-btn');
      if (muteBtn) muteBtn.style.display = 'none';
      this.render();
    },

    hideLobby() {
      const el = document.getElementById('f4t-custom-lobby');
      if (el) el.style.display = 'none';
      const muteBtn = document.getElementById('f4t-ingame-mute-btn');
      if (muteBtn) muteBtn.style.display = 'flex';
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
            width: '46px',
            height: '46px',
          })
        );

        const nameBox = document.createElement('div');
        nameBox.className = 'f4t-name-box';
        const nameIframe = free4Talk.createClientIframe('name', occId, {
          fontSize: '13px',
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
          leaveBtn.textContent = 'Leave';
          leaveBtn.onclick = () =>
            LobbyController.requestSeatAction('LEAVE', seatNum);
          seatEl.appendChild(leaveBtn);
        }
      } else {
        seatEl.classList.remove('occupied');
        const label = document.createElement('div');
        label.style.color = '#93c5fd';
        label.style.fontSize = '13px';
        label.textContent = `Player ${seatNum}`;
        seatEl.appendChild(label);

        if (!APP_STATE.lobby.inProgress && !amISeatedElsewhere) {
          const sitBtn = document.createElement('button');
          sitBtn.className = 'f4t-btn f4t-btn-sit';
          sitBtn.textContent = 'Sit';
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
            ? 'Start Match'
            : 'Waiting for 2 Players...';
          startBtn.onclick = () => LobbyController.ownerStartMatch();
          ownerBox.appendChild(startBtn);
        } else {
          const status = document.createElement('div');
          status.style.textAlign = 'center';
          status.style.padding = '4px 0';
          status.style.color = '#fde047';
          status.style.fontSize = '12px';
          status.textContent = APP_STATE.lobby.inProgress
            ? 'Match in progress...'
            : bothSeated
            ? 'Waiting for Host to start...'
            : 'Pick a seat or play Offline.';
          ownerBox.appendChild(status);
        }

        const myId = String(APP_STATE.me.id || '');
        const { seat1, seat2, inProgress } = APP_STATE.lobby;
        if (inProgress && myId && myId !== seat1 && myId !== seat2) {
          const watchBtn = document.createElement('button');
          watchBtn.className = 'f4t-btn f4t-btn-watch';
          watchBtn.textContent = '👁 Watch Match';
          watchBtn.onclick = () => Spectator.start();
          ownerBox.appendChild(watchBtn);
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
              width: '26px',
              height: '26px',
            })
          );

          const nm = document.createElement('div');
          nm.className = 'f4t-chip-name';
          nm.appendChild(
            free4Talk.createClientIframe('name', p.id, {
              fontSize: '12px',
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
            badge.textContent = tags.join('•');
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
          if (['PLAYER', 'SPECTATOR'].includes(APP_STATE.localMode)) {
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
  // Spectator Mode
  //
  // Seat 1 sees every game packet of the match (its own and its opponent's), so
  // it alone relays them, in order, to whoever is watching. The watcher runs the
  // regular online game against a fake opponent, with all input disabled, and
  // replays the shots of both players through the game's own "opponent" code.
  // ==========================================================================
  const GAME_MSG = {
    RACKUP: 'REALTIME_GAME_RACKUP',
    SHOT: 'REALTIME_GAME_SHOT',
    SHOT_COMPLETE: 'REALTIME_GAME_SHOT_COMPLETE',
    CUE: 'REALTIME_CUE_UPDATE',
    CUE_BALL: 'REALTIME_CUE_BALL_UPDATE',
    ENGLISH: 'REALTIME_ENGLISH_UPDATE',
    QUIT: 'REALTIME_CANCELLED',
    PING: 'REALTIME_PING',
    HANDSHAKE: 'REALTIME_HANDSHAKE_REQUEST',
    PROFILE: 'MATCH_MAKING_HANDSHAKE',
  };
  const RELAYED = [
    GAME_MSG.RACKUP,
    GAME_MSG.SHOT,
    GAME_MSG.SHOT_COMPLETE,
    GAME_MSG.CUE,
    GAME_MSG.CUE_BALL,
    GAME_MSG.ENGLISH,
    GAME_MSG.QUIT,
  ];

  // Seat whose turn it is (or who won) after a shot, from the game's ShotOutcome:
  // 0 = same player, 1 = other player, 2 = shooter wins, 3 = other player wins
  const readOutcome = (seat, tableState) => {
    const outcome = tableState.shotOutcome;
    return {
      seat: outcome === 1 || outcome === 3 ? 3 - seat : seat,
      won: outcome === 2 || outcome === 3,
    };
  };

  // Runs on seat 1: remembers the last known table and forwards packets
  const SpectatorRelay = {
    watchers: new Set(),
    // `table`: last settled table, `shot`: shot still rolling, `cueBall`: last ball-in-hand move
    snapshot: { table: null, shot: null, cueBall: null },
    turnStartedAt: 0,

    push(fromId, { id, payload }) {
      if (!RELAYED.includes(id)) return;
      if (String(APP_STATE.me.id) !== APP_STATE.lobby.seat1) return;
      const seat = String(fromId) === APP_STATE.lobby.seat1 ? 1 : 2;
      const packet = { seat, id, payload };

      if (id === GAME_MSG.RACKUP || id === GAME_MSG.SHOT_COMPLETE) {
        this.snapshot = { table: packet, shot: null, cueBall: null };
        this.turnStartedAt = Date.now();
      } else if (id === GAME_MSG.SHOT) {
        this.snapshot.shot = packet;
      } else if (id === GAME_MSG.CUE_BALL) {
        this.snapshot.cueBall = packet;
      }

      const present = new Set(getAllRoomUsers().map(p => p.id));
      const targets = Array.from(this.watchers).filter(w => present.has(w));
      const send =
        id === GAME_MSG.CUE
          ? free4Talk.sendUdpMessage
          : free4Talk.sendTcpMessage;
      send(targets, { _spectate: 'PACKET', packet });
    },

    onJoin(fromId) {
      const { seat1, seat2 } = APP_STATE.lobby;
      if (APP_STATE.localMode !== 'PLAYER') return;
      if (String(APP_STATE.me.id) !== seat1 || fromId === seat2) return;
      this.watchers.add(fromId);
      free4Talk.sendTcpMessage(fromId, {
        _spectate: 'SNAPSHOT',
        snapshot: this.snapshot,
        turnElapsed: Date.now() - this.turnStartedAt,
      });
    },
  };

  // Runs on the watcher
  const Spectator = {
    OPPONENT_ID: 'f4t-spectated-player-2',
    OWNER_LOBBY_KEY: 'f4t-8-ball-pool-owner-lobby',
    seats: [],
    game: null, // { manager, rules, visuals }
    synced: false,
    queue: [],
    replaying: false,
    replayCompleted: false,
    over: false,

    start() {
      const { seat1, seat2, inProgress } = APP_STATE.lobby;
      if (!inProgress || !seat1 || !seat2 || !activeSocket) return;
      this.seats = [String(seat1), String(seat2)];
      APP_STATE.localMode = 'SPECTATOR';
      LobbyUI.hideLobby();
      LobbyUI.showFloatingBar('👁 Watching Match');
      // Over the game's (disabled) back button, clear of the pocketed balls
      Object.assign(document.getElementById('f4t-floating-controls').style, {
        left: '10px',
        transform: 'none',
      });

      // Swallows every click/touch/wheel meant for the game underneath
      const shield = document.createElement('div');
      shield.id = 'f4t-spectator-shield';
      document.body.appendChild(shield);

      launchGameMode('ONLINE');
      this.waitForGame();
    },

    leave() {
      free4Talk.sendTcpMessage(this.seats[0], { _spectate: 'LEAVE' });
      if (APP_STATE.me.role !== 'OWNER') return;
      // Going back reloads the page. The owner holds the room's lobby state, so
      // free it after the match, or keep it while the match is still going.
      if (this.over) {
        Object.assign(APP_STATE.lobby, {
          seat1: null,
          seat2: null,
          inProgress: false,
        });
        LobbyController.broadcastLobbyState();
      } else {
        try {
          window.sessionStorage.setItem(
            this.OWNER_LOBBY_KEY,
            JSON.stringify(APP_STATE.lobby)
          );
        } catch (e) {}
      }
    },

    restoreOwnerLobby() {
      try {
        const saved = window.sessionStorage.getItem(this.OWNER_LOBBY_KEY);
        if (!saved) return;
        window.sessionStorage.removeItem(this.OWNER_LOBBY_KEY);
        const parsed = JSON.parse(saved);
        APP_STATE.lobby = {
          ...parsed,
          cueSettings: parsed.cueSettings || loadSavedCueSettings(),
        };
        LobbyController.onParticipantsUpdated();
      } catch (e) {}
    },

    onMessage(fromId, data) {
      if (data._spectate === 'JOIN') {
        SpectatorRelay.onJoin(fromId);
      } else if (data._spectate === 'LEAVE') {
        SpectatorRelay.watchers.delete(fromId);
      } else if (
        APP_STATE.localMode === 'SPECTATOR' &&
        fromId === this.seats[0]
      ) {
        if (data._spectate === 'SNAPSHOT' && !this.synced) {
          this.synced = true;
          this.applySnapshot(data.snapshot, data.turnElapsed);
        } else if (data._spectate === 'PACKET' && this.synced) {
          this.queue.push(data.packet);
          this.drain();
        }
      }
    },

    // ------------------------------------------------------------------------
    // Fake opponent: just enough answers for the game to start and stay online
    // ------------------------------------------------------------------------
    emit(id, payload) {
      activeSocket._emitToGame({
        type: 'post',
        id,
        payload,
        sender_id: this.OPPONENT_ID,
      });
    },

    onMatchmaking() {
      activeSocket.isSearching = false;
      activeSocket._emitToGame({
        type: 'matchmaking_success',
        queue: activeSocket.currentQueue,
        opponent_player_id: this.OPPONENT_ID,
      });
      activeSocket._renderF4TPlayerOverlays(this.seats[0], this.seats[1]);
    },

    answerGame({ id, payload }) {
      setTimeout(() => {
        if (id === GAME_MSG.PROFILE) {
          this.emit('ok', { requestID: payload.requestID });
          this.emit(id, {
            ...payload,
            id: this.OPPONENT_ID,
            name: 'Player 2',
            okConfirmation: false,
          });
        } else if (id === GAME_MSG.HANDSHAKE) {
          // The highest number breaks; ours is always < 1, so we wait for a rack
          this.emit(id, { nr: 2, timestamp: Date.now(), cueBoost: false });
        } else if (id === GAME_MSG.PING) {
          this.emit(id, {});
        }
      }, 50);
    },

    // ------------------------------------------------------------------------
    // Game setup
    // ------------------------------------------------------------------------
    waitForGame() {
      const timer = setInterval(() => {
        const manager = gameInfo && gameInfo.getModeManager();
        if (!this.game) {
          if (!manager || !manager.visuals) return;
          if (manager.state !== 'opponent_turn') return;
          this.takeControl(manager);
        }
        if (this.synced) {
          clearInterval(timer);
          return;
        }
        // Repeated until seat 1 answers
        const now = Date.now();
        if (now - (this.lastJoinAt || 0) < 2000) return;
        this.lastJoinAt = now;
        free4Talk.sendTcpMessage(this.seats[0], { _spectate: 'JOIN' });
      }, 100);
    },

    takeControl(manager) {
      const { rules, visuals } = manager;
      const { poolCanvas } = manager.pool;
      this.game = { manager, rules, visuals };
      const leftId = gameInfo.leftPlayerID;
      const rightId = gameInfo.rightPlayerID;
      const isLeftTurn = () => rules.getCurrentPlayer().id === leftId;
      rules.getPlayerByIndex(0).name = 'Player 1';
      rules.getPlayerByIndex(1).name = 'Player 2';

      // Both seats are remote: accept opponent packets on either turn, and never
      // act (send, time out, take input) as the local player
      manager.isState = state =>
        state === 'opponent_turn'
          ? ['player_turn', 'opponent_turn'].includes(manager.state)
          : state !== 'player_turn' && manager.state === state;
      visuals.unblockInput = () => visuals.blockInput();
      poolCanvas.unblockInput = () => visuals.blockInput();
      visuals.blockInput();

      // The game always hands a replayed turn back to the left player
      rules.onOpponentTurnReplaying = () => {
        rules.setCurrentPlayerByID(isLeftTurn() ? rightId : leftId);
        rules.updatePlayerClassification();
        rules._turnStateManager.clearTurn();
      };

      // Third-person texts instead of "You ..." / "Your turn"
      rules.playerInTurn = () => false;
      const showTurnMessage = poolCanvas.showTurnMessage.bind(poolCanvas);
      poolCanvas.showTurnMessage = () => {
        const right = gameInfo._rightPlayer;
        const { name } = right;
        right.name = rules.getCurrentPlayer().name;
        showTurnMessage(false);
        right.name = name;
      };
      const dispatchEvent = rules.dispatchEvent.bind(rules);
      rules.dispatchEvent = (event, ...args) => {
        // No "You are solids/stripes" animation
        if (event.type === 'classificationChanged')
          event._shouldAnimate = false;
        return dispatchEvent(event, ...args);
      };

      // Own result screen instead of the "You win/lose" flow
      rules.gameEndingAnimation = () => Promise.resolve();
      manager.onGameEnded = leftWins => this.showResult(leftWins ? 1 : 2);

      rules.addEventListener('ShotEvent.complete', () => {
        // The game finishes handling the shot right after this event
        setTimeout(() => {
          this.replaying = false;
          this.drain();
        }, 0);
      });
    },

    setTurn(seat) {
      const { rules } = this.game;
      const id = seat === 1 ? gameInfo.leftPlayerID : gameInfo.rightPlayerID;
      if (rules.getCurrentPlayer().id !== id) rules.setCurrentPlayerByID(id);
    },

    // ------------------------------------------------------------------------
    // Playback
    // ------------------------------------------------------------------------
    applySnapshot({ table, shot, cueBall }, turnElapsed) {
      // No table yet: the players are still loading, the rack will come live
      if (!table) return;
      this.rack(table.seat, table.payload, turnElapsed);
      if (table.id === GAME_MSG.SHOT_COMPLETE) {
        const next = readOutcome(table.seat, table.payload.tableState);
        if (next.won) {
          this.showResult(next.seat);
          return;
        }
        this.setTurn(next.seat);
      }
      [cueBall, shot].filter(Boolean).forEach(p => this.queue.push(p));
      this.drain();
    },

    rack(seat, payload, elapsed = 0) {
      // Solids/stripes in a table state are relative to the player who sent it
      this.setTurn(seat);
      this.emit(GAME_MSG.RACKUP, {
        ...payload,
        timestamp: Date.now() - elapsed,
      });
      this.game.visuals.updateUI();
    },

    drain() {
      while (this.queue.length > 0 && !this.over) {
        if (this.replaying) {
          // Only the end of the shot being replayed may overtake the replay
          const next = this.queue.findIndex(p =>
            [GAME_MSG.SHOT, GAME_MSG.SHOT_COMPLETE].includes(p.id)
          );
          if (
            this.replayCompleted ||
            next < 0 ||
            this.queue[next].id !== GAME_MSG.SHOT_COMPLETE
          )
            return;
          this.play(this.queue.splice(next, 1)[0]);
        } else {
          // Fell behind (e.g. hidden tab): each shot carries the full table, so
          // jump straight to the latest one
          const lastShot = this.queue.map(p => p.id).lastIndexOf(GAME_MSG.SHOT);
          if (lastShot > 0) this.queue.splice(0, lastShot);
          this.play(this.queue.shift());
        }
      }
    },

    play({ seat, id, payload }) {
      const { rules, visuals } = this.game;
      const isTheirTurn =
        rules.getCurrentPlayer().id ===
        (seat === 1 ? gameInfo.leftPlayerID : gameInfo.rightPlayerID);

      switch (id) {
        case GAME_MSG.RACKUP:
          this.rack(seat, payload);
          break;
        case GAME_MSG.SHOT:
          this.setTurn(seat);
          this.replaying = true;
          this.replayCompleted = false;
          this.emit(id, payload);
          break;
        case GAME_MSG.SHOT_COMPLETE:
          this.replayCompleted = true;
          this.emit(id, { ...payload, timestamp: Date.now() });
          break;
        case GAME_MSG.CUE:
          if (!isTheirTurn) return;
          if (seat === 1 && payload.cue) {
            gameInfo.playerCue = gameInfo.getCueById(payload.cue);
          }
          this.emit(id, seat === 1 ? { ...payload, cue: undefined } : payload);
          break;
        case GAME_MSG.CUE_BALL:
          if (isTheirTurn) this.emit(id, payload);
          break;
        case GAME_MSG.ENGLISH:
          // Without a position it only toggles the player's spin popup
          if (isTheirTurn && payload.x !== undefined) this.emit(id, payload);
          break;
        case GAME_MSG.QUIT:
          visuals.blockInput();
          this.showResult(3 - seat);
          break;
        default:
          break;
      }
    },

    showResult(winnerSeat) {
      if (this.over) return;
      this.over = true;
      const { manager } = this.game;
      manager.stopTimers();
      activeSocket._removeF4TPlayerOverlays();

      const winnerId = this.seats[winnerSeat - 1];
      const result = document.createElement('div');
      result.id = 'f4t-spectator-result';
      const title = document.createElement('div');
      title.textContent = '🏆 Winner';
      const avatar = document.createElement('div');
      avatar.className = 'f4t-avatar-box';
      avatar.appendChild(
        free4Talk.createClientIframe('avatar', winnerId, {
          width: '88px',
          height: '88px',
        })
      );
      const name = document.createElement('div');
      name.className = 'f4t-name-box';
      const nameIframe = free4Talk.createClientIframe('name', winnerId, {
        fontSize: '18px',
        fontWeight: 'bold',
        color: '#ffffff',
        textAlign: 'center',
      });
      nameIframe.style.width = '100%';
      name.appendChild(nameIframe);
      result.append(title, avatar, name);
      document.body.appendChild(result);
      LobbyUI.showFloatingBar('Match Over');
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
    syncAudioMuteState();
    LobbyUI.init();
    ['force', 'aim', 'spin'].forEach(stat => {
      const input = document.getElementById(`f4t-set-${stat}`);
      if (!input) return;
      input.addEventListener('input', e => {
        if (APP_STATE.me.role !== 'OWNER') return;
        const val = Number(e.target.value);
        APP_STATE.lobby.cueSettings[stat] = val;
        saveCueSettings(APP_STATE.lobby.cueSettings);
        document.getElementById(`f4t-val-${stat}`).textContent = String(val);
        LobbyController.broadcastLobbyState();
      });
    });
    if (APP_STATE.me.role !== 'OWNER') {
      const ownerId = getOwnerId();
      if (ownerId) {
        free4Talk.sendTcpMessage(ownerId, { _lobbySyncRequest: true });
      }
    } else {
      Spectator.restoreOwnerLobby();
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
      if (data.lobby.cueSettings) {
        saveCueSettings(data.lobby.cueSettings);
      }
      if (APP_STATE.localMode === 'LOBBY') {
        LobbyUI.render();
      }
      return;
    }
    if (data._lobbyStartMatch) {
      LobbyController.handleMatchStart(data.seat1, data.seat2);
      return;
    }
    if (data._spectate) {
      Spectator.onMessage(String(from), data);
      return;
    }
    if (data._lobbyAbortMatch) {
      if (['PLAYER', 'SPECTATOR'].includes(APP_STATE.localMode)) {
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
        if (APP_STATE.localMode === 'SPECTATOR') {
          setTimeout(() => Spectator.onMatchmaking(), 50);
          return;
        }
        this._tryMatchmaking();
      } else if (data.type === 'post') {
        if (APP_STATE.localMode === 'SPECTATOR') {
          Spectator.answerGame(data);
          return;
        }
        if (APP_STATE.localMode !== 'PLAYER' || !this.opponentF4tId) return;
        SpectatorRelay.push(APP_STATE.me.id, data);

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
      SpectatorRelay.push(fromId, data);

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
          position: 'fixed',
          border: 'none',
          background: 'transparent',
          pointerEvents: 'none',
          display: 'none',
          ...styles,
        });
        container.appendChild(iframe);
        return iframe;
      };

      // Left player iframes
      const leftAvIframe = mountBox(
        free4Talk.createClientIframe('avatar', leftParticipantId, {
          width: '100%',
          height: '100%',
        }),
        { borderRadius: '6px' }
      );
      const leftNameIframe = mountBox(
        free4Talk.createClientIframe('name', leftParticipantId, {
          fontSize: '14px',
          fontWeight: 'bold',
          color: '#ffffff',
          textAlign: 'left',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }),
        {}
      );

      // Right player iframes
      const rightAvIframe = mountBox(
        free4Talk.createClientIframe('avatar', rightParticipantId, {
          width: '100%',
          height: '100%',
        }),
        { borderRadius: '6px' }
      );
      const rightNameIframe = mountBox(
        free4Talk.createClientIframe('name', rightParticipantId, {
          fontSize: '14px',
          fontWeight: 'bold',
          color: '#ffffff',
          textAlign: 'right',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }),
        {}
      );

      document.body.appendChild(container);

      const applyBox = (el, r) => {
        if (!el || !r) return;
        Object.assign(el.style, {
          display: 'block',
          left: `${r.left}px`,
          top: `${r.top}px`,
          width: `${r.width}px`,
          height: `${r.height}px`,
        });
      };

      const syncOverlayPositions = async () => {
        const rects = await getIngameHudPlayerRects();
        if (!rects || !rects.left || !rects.right) return false;
        applyBox(leftAvIframe, rects.left.avatar);
        applyBox(leftNameIframe, rects.left.name);
        applyBox(rightAvIframe, rects.right.avatar);
        applyBox(rightNameIframe, rects.right.name);
        return true;
      };

      // Re-sync repeatedly over ~800ms so we capture the final position
      // after the game finishes debouncing/re-laying out its canvas & HUD
      const scheduleSettledSync = () => {
        if (this._overlaySyncTimer) {
          clearInterval(this._overlaySyncTimer);
          this._overlaySyncTimer = null;
        }
        let ticks = 0;
        syncOverlayPositions();
        this._overlaySyncTimer = setInterval(async () => {
          ticks++;
          await syncOverlayPositions();
          if (ticks >= 10) {
            clearInterval(this._overlaySyncTimer);
            this._overlaySyncTimer = null;
          }
        }, 80);
      };

      // Initial sync while entering the match
      let initAttempts = 0;
      this._overlaySyncTimer = setInterval(async () => {
        initAttempts++;
        const ok = await syncOverlayPositions();
        if (ok && initAttempts > 15) {
          clearInterval(this._overlaySyncTimer);
          this._overlaySyncTimer = null;
        }
      }, 200);

      // Listen to window resize and run settled sync after the game updates its layout
      this._overlayResizeHandler = () => {
        scheduleSettledSync();
      };
      window.addEventListener('resize', this._overlayResizeHandler);
    }

    _removeF4TPlayerOverlays() {
      if (this._overlaySyncTimer) {
        clearInterval(this._overlaySyncTimer);
        this._overlaySyncTimer = null;
      }
      if (this._overlayResizeHandler) {
        window.removeEventListener('resize', this._overlayResizeHandler);
        this._overlayResizeHandler = null;
      }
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
      const isSpectator = APP_STATE.localMode === 'SPECTATOR';
      if (!activeSocket || !APP_STATE.me.id) return;
      if (!activeSocket.opponentF4tId && !isSpectator) return;

      const container = document.querySelector('.matching_players');
      if (!container) return;

      const myId = isSpectator ? Spectator.seats[0] : String(APP_STATE.me.id);
      const oppId = isSpectator
        ? Spectator.seats[1]
        : String(activeSocket.opponentF4tId);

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
