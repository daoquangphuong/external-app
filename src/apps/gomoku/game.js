/* ========================================
 * GOMOKU
 * ======================================== */

const SVG_NS = 'http://www.w3.org/2000/svg';

/* ========================================
 * CONSTANTS
 * ======================================== */

const PLAYER_BLACK = 1;
const PLAYER_WHITE = -1;

const PLAYER_1 = 1;
const PLAYER_2 = 2;

const BOARD_START = 3.333;
const BOARD_END = 96.667;

const DIRECTIONS = [[1, 0], [0, 1], [1, 1], [1, -1]];

/* ========================================
 * STATE
 * ======================================== */

const STATE = {
  /*
   * Board
   *
   * board[y][x]
   *
   *  0 = empty
   *  1 = black
   * -1 = white
   */
  size: 15,

  board: [],

  /*
   * Players
   *
   * player 1 = black
   * player 2 = white
   */
  players: {
    1: null,
    2: null,
  },

  /*
   * Current turn.
   */
  currentPlayer: PLAYER_1,

  /*
   * Last move.
   *
   * {
   *   x,
   *   y,
   *   value,
   * }
   */
  lastMove: null,

  /*
   * Winning cells.
   *
   * [
   *   [x, y],
   *   [x, y],
   * ]
   */
  winningCells: [],

  /*
   * Game result.
   *
   * null = playing
   * 1    = player 1 wins
   * 2    = player 2 wins
   */
  gameOver: false,

  winner: null,

  /*
   * Turn timer.
   */
  turnTime: 30,

  remainingTime: 30,

  timerId: null,
};

/* ========================================
 * DOM
 * ======================================== */

const DOM = {
  board: document.querySelector('#game-board'),

  boardSizeBadge: document.querySelector('#board-size-badge'),

  turnText: document.querySelector('#turn-text'),

  turnStone: document.querySelector('#turn-stone'),

  timer: document.querySelector('#timer'),

  settingsButton: document.querySelector('#settings-button'),

  settingsModal: document.querySelector('#settings-modal'),

  closeSettings: document.querySelector('#close-settings'),

  cancelSettings: document.querySelector('#cancel-settings'),

  createGame: document.querySelector('#create-game'),

  players: {
    1: document.querySelector('.player[data-player="1"]'),

    2: document.querySelector('.player[data-player="2"]'),
  },
};

/* ========================================
 * SVG
 * ======================================== */

const SVG = {
  defs: null,

  background: null,

  lines: null,

  cells: null,

  stones: null,
};

/* ========================================
 * INITIALIZATION
 * ======================================== */

function Init() {
  InitSvg();

  BindEvents();

  /*
   * Initial players.
   *
   * Remove these when connecting
   * to your real player system.
   */
  SetPlayer(PLAYER_1, {
    id: 'alice',
    name: 'Alice',
  });

  SetPlayer(PLAYER_2, {
    id: 'bob',
    name: 'Bob',
  });

  /*
   * Initial board.
   */
  CreateBoard(15);
}

/* ========================================
 * SVG INITIALIZATION
 * ======================================== */

function InitSvg() {
  if (!DOM.board) {
    throw new Error('Gomoku board SVG was not found.');
  }

  /*
   * Create defs.
   */
  SVG.defs = GetOrCreateSvgElement('defs', 'gomoku-defs');

  /*
   * Create gradients.
   */
  CreateGradients();

  /*
   * Create rendering layers.
   */
  SVG.background = GetOrCreateSvgGroup('gomoku-background');

  SVG.lines = GetOrCreateSvgGroup('gomoku-lines');

  SVG.cells = GetOrCreateSvgGroup('gomoku-cells');

  SVG.stones = GetOrCreateSvgGroup('gomoku-stones');
}

/**
 * Get or create SVG element.
 *
 * @param {string} tagName
 * @param {string} id
 * @returns {SVGElement}
 */
function GetOrCreateSvgElement(tagName, id) {
  let element = DOM.board.querySelector(`#${id}`);

  if (element) {
    return element;
  }

  element = document.createElementNS(SVG_NS, tagName);

  element.setAttribute('id', id);

  DOM.board.appendChild(element);

  return element;
}

/**
 * Get or create SVG group.
 *
 * @param {string} id
 * @returns {SVGGElement}
 */
function GetOrCreateSvgGroup(id) {
  return GetOrCreateSvgElement('g', id);
}

/* ========================================
 * GRADIENTS
 * ======================================== */

function CreateGradients() {
  /*
   * Black.
   */
  const blackGradient = document.createElementNS(SVG_NS, 'radialGradient');

  blackGradient.setAttribute('id', 'blackStone');

  blackGradient.setAttribute('cx', '32%');

  blackGradient.setAttribute('cy', '27%');

  blackGradient.setAttribute('r', '72%');

  AddGradientStop(blackGradient, '0%', '#666');

  AddGradientStop(blackGradient, '18%', '#303030');

  AddGradientStop(blackGradient, '65%', '#111');

  AddGradientStop(blackGradient, '100%', '#050505');

  SVG.defs.appendChild(blackGradient);

  /*
   * White.
   */
  const whiteGradient = document.createElementNS(SVG_NS, 'radialGradient');

  whiteGradient.setAttribute('id', 'whiteStone');

  whiteGradient.setAttribute('cx', '32%');

  whiteGradient.setAttribute('cy', '27%');

  whiteGradient.setAttribute('r', '72%');

  AddGradientStop(whiteGradient, '0%', '#fff');

  AddGradientStop(whiteGradient, '35%', '#f4f4f4');

  AddGradientStop(whiteGradient, '100%', '#d0d0d0');

  SVG.defs.appendChild(whiteGradient);
}

/**
 * Add SVG gradient stop.
 *
 * @param {SVGGradientElement} gradient
 * @param {string} offset
 * @param {string} color
 */
function AddGradientStop(gradient, offset, color) {
  const stop = document.createElementNS(SVG_NS, 'stop');

  stop.setAttribute('offset', offset);

  stop.setAttribute('stop-color', color);

  gradient.appendChild(stop);
}

/* ========================================
 * BOARD GEOMETRY
 * ======================================== */

/**
 * Get cell size.
 *
 * Board has N × N cells.
 *
 * @returns {number}
 */
function GetCellSize() {
  return (BOARD_END - BOARD_START) / STATE.size;
}

/**
 * Get cell center.
 *
 * @param {number} x
 * @param {number} y
 * @returns {{x: number, y: number}}
 */
function GetCellCenter(x, y) {
  const cellSize = GetCellSize();

  return {
    x: BOARD_START + (x + 0.5) * cellSize,

    y: BOARD_START + (y + 0.5) * cellSize,
  };
}

/**
 * Check coordinate.
 *
 * @param {number} x
 * @param {number} y
 * @returns {boolean}
 */
function IsValidPosition(x, y) {
  return (
    Number.isInteger(x) &&
    Number.isInteger(y) &&
    x >= 0 &&
    x < STATE.size &&
    y >= 0 &&
    y < STATE.size
  );
}

/* ========================================
 * BOARD
 * ======================================== */

/**
 * Create a new board.
 *
 * @param {number} size
 */
function CreateBoard(size) {
  if (!Number.isInteger(size) || size < 5) {
    throw new Error('Board size must be >= 5.');
  }

  StopTimer();

  STATE.size = size;

  STATE.board = Array.from({ length: size }, () => Array(size).fill(0));

  STATE.currentPlayer = PLAYER_1;

  STATE.lastMove = null;

  STATE.winningCells = [];

  STATE.gameOver = false;

  STATE.winner = null;

  STATE.remainingTime = STATE.turnTime;

  RenderBoard();

  UpdateGameUI();

  StartTimer();
}

/**
 * Clear current board.
 */
function ClearBoard() {
  for (let y = 0; y < STATE.size; y += 1) {
    STATE.board[y].fill(0);
  }

  STATE.lastMove = null;

  STATE.winningCells = [];

  STATE.gameOver = false;

  STATE.winner = null;

  RenderBoard();

  UpdateGameUI();
}

/**
 * Create new game.
 *
 * @param {number} size
 */
function NewGame(size = STATE.size) {
  CreateBoard(size);
}

/**
 * Render complete board.
 */
function RenderBoard() {
  RenderBackground();

  RenderLines();

  RenderCells();

  RenderAllStones();
}

/* ========================================
 * BACKGROUND
 * ======================================== */

function RenderBackground() {
  SVG.background.replaceChildren();

  const rect = document.createElementNS(SVG_NS, 'rect');

  rect.setAttribute('x', BOARD_START);

  rect.setAttribute('y', BOARD_START);

  rect.setAttribute('width', BOARD_END - BOARD_START);

  rect.setAttribute('height', BOARD_END - BOARD_START);

  rect.setAttribute('fill', '#d9a85c');

  SVG.background.appendChild(rect);
}

/* ========================================
 * GRID
 * ======================================== */

function RenderLines() {
  SVG.lines.replaceChildren();

  const cellSize = GetCellSize();

  /*
   * N + 1 lines create N × N cells.
   */
  for (let index = 0; index <= STATE.size; index += 1) {
    const position = BOARD_START + index * cellSize;

    /*
     * Vertical.
     */
    const vertical = document.createElementNS(SVG_NS, 'line');

    vertical.setAttribute('x1', position);

    vertical.setAttribute('y1', BOARD_START);

    vertical.setAttribute('x2', position);

    vertical.setAttribute('y2', BOARD_END);

    vertical.classList.add('board-line');

    SVG.lines.appendChild(vertical);

    /*
     * Horizontal.
     */
    const horizontal = document.createElementNS(SVG_NS, 'line');

    horizontal.setAttribute('x1', BOARD_START);

    horizontal.setAttribute('y1', position);

    horizontal.setAttribute('x2', BOARD_END);

    horizontal.setAttribute('y2', position);

    horizontal.classList.add('board-line');

    SVG.lines.appendChild(horizontal);
  }
}

/* ========================================
 * PLAYABLE CELLS
 * ======================================== */

function RenderCells() {
  SVG.cells.replaceChildren();

  const cellSize = GetCellSize();

  for (let y = 0; y < STATE.size; y += 1) {
    for (let x = 0; x < STATE.size; x += 1) {
      const cell = document.createElementNS(SVG_NS, 'rect');

      cell.setAttribute('x', BOARD_START + x * cellSize);

      cell.setAttribute('y', BOARD_START + y * cellSize);

      cell.setAttribute('width', cellSize);

      cell.setAttribute('height', cellSize);

      cell.setAttribute('fill', 'transparent');

      cell.dataset.x = x;

      cell.dataset.y = y;

      cell.classList.add('board-cell');

      SVG.cells.appendChild(cell);
    }
  }
}

/* ========================================
 * CELL
 * ======================================== */

/**
 * Set cell.
 *
 * @param {number} x
 * @param {number} y
 * @param {number} value
 * @returns {boolean}
 */
function SetCell(x, y, value) {
  if (!IsValidPosition(x, y)) {
    return false;
  }

  if (value !== 0 && value !== PLAYER_BLACK && value !== PLAYER_WHITE) {
    return false;
  }

  STATE.board[y][x] = value;

  RenderCell(x, y);

  return true;
}

/**
 * Get cell.
 *
 * @param {number} x
 * @param {number} y
 * @returns {number}
 */
function GetCell(x, y) {
  if (!IsValidPosition(x, y)) {
    return 0;
  }

  return STATE.board[y][x];
}

/**
 * Render one cell.
 *
 * @param {number} x
 * @param {number} y
 */
function RenderCell(x, y) {
  RemoveRenderedStone(x, y);

  const value = GetCell(x, y);

  if (value === 0) {
    return;
  }

  RenderStone(x, y, value);
}

/**
 * Remove rendered stone.
 *
 * @param {number} x
 * @param {number} y
 */
function RemoveRenderedStone(x, y) {
  SVG.stones
    .querySelectorAll(`[data-x="${x}"][data-y="${y}"]`)
    .forEach(element => {
      element.remove();
    });
}

/* ========================================
 * STONES
 * ======================================== */

/**
 * Render all stones.
 */
function RenderAllStones() {
  SVG.stones.replaceChildren();

  for (let y = 0; y < STATE.size; y += 1) {
    for (let x = 0; x < STATE.size; x += 1) {
      const value = GetCell(x, y);

      if (value !== 0) {
        RenderStone(x, y, value);
      }
    }
  }
}

/**
 * Render one stone.
 *
 * @param {number} x
 * @param {number} y
 * @param {number} value
 */
function RenderStone(x, y, value) {
  const center = GetCellCenter(x, y);

  const cellSize = GetCellSize();

  const stone = document.createElementNS(SVG_NS, 'circle');

  stone.setAttribute('cx', center.x);

  stone.setAttribute('cy', center.y);

  /*
   * Leave visible space between
   * stone and grid lines.
   */
  stone.setAttribute('r', cellSize * 0.36);

  stone.dataset.x = x;

  stone.dataset.y = y;

  stone.classList.add('stone');

  if (value === PLAYER_BLACK) {
    stone.classList.add('stone-black');
  } else {
    stone.classList.add('stone-white');
  }

  /*
   * Winning line.
   */
  if (IsWinningCell(x, y)) {
    stone.classList.add('winning-stone');
  }

  /*
   * Last move.
   */
  if (IsLastMove(x, y)) {
    stone.classList.add('last-move-stone');
  }

  SVG.stones.appendChild(stone);

  /*
   * Draw marker after stone so
   * it is always visible.
   */
  if (IsLastMove(x, y)) {
    RenderLastMoveMarker(center.x, center.y, cellSize, x, y);
  }
}

/**
 * Render last move marker.
 *
 * @param {number} x
 * @param {number} y
 * @param {number} cellSize
 * @param {number} cellX
 * @param {number} cellY
 */
function RenderLastMoveMarker(x, y, cellSize, cellX, cellY) {
  const marker = document.createElementNS(SVG_NS, 'circle');

  marker.setAttribute('cx', x);

  marker.setAttribute('cy', y);

  marker.setAttribute('r', cellSize * 0.085);

  marker.dataset.x = cellX;

  marker.dataset.y = cellY;

  marker.classList.add('last-move');

  SVG.stones.appendChild(marker);
}

/**
 * Check last move.
 *
 * @param {number} x
 * @param {number} y
 * @returns {boolean}
 */
function IsLastMove(x, y) {
  return STATE.lastMove?.x === x && STATE.lastMove?.y === y;
}

/**
 * Check winning cell.
 *
 * @param {number} x
 * @param {number} y
 * @returns {boolean}
 */
function IsWinningCell(x, y) {
  return STATE.winningCells.some(
    ([winningX, winningY]) => winningX === x && winningY === y
  );
}

/* ========================================
 * GAMEPLAY
 * ======================================== */

/**
 * Play a move.
 *
 * @param {number} x
 * @param {number} y
 * @returns {boolean}
 */
function PlayMove(x, y) {
  /*
   * Cannot play after game ends.
   */
  if (STATE.gameOver) {
    return false;
  }

  /*
   * Invalid position.
   */
  if (!IsValidPosition(x, y)) {
    return false;
  }

  /*
   * Occupied.
   */
  if (GetCell(x, y) !== 0) {
    return false;
  }

  const value = STATE.currentPlayer === PLAYER_1 ? PLAYER_BLACK : PLAYER_WHITE;

  /*
   * Save previous marker.
   */
  const previousMove = STATE.lastMove;

  /*
   * Place stone.
   */
  SetCell(x, y, value);

  /*
   * Update last move.
   */
  STATE.lastMove = {
    x,
    y,
    value,
  };

  /*
   * Remove marker from previous move.
   */
  if (previousMove) {
    RenderCell(previousMove.x, previousMove.y);
  }

  /*
   * Render current move.
   */
  RenderCell(x, y);

  /*
   * Check winner.
   */
  if (CheckWinner(x, y, value)) {
    STATE.gameOver = true;

    STATE.winner = STATE.currentPlayer;

    StopTimer();

    RenderWinningCells();

    UpdateGameUI();

    return true;
  }

  /*
   * Check draw.
   */
  if (IsBoardFull()) {
    STATE.gameOver = true;

    STATE.winner = null;

    StopTimer();

    UpdateGameUI();

    return true;
  }

  /*
   * Next player.
   */
  SwitchTurn();

  return true;
}

/**
 * Switch turn.
 */
function SwitchTurn() {
  STATE.currentPlayer = STATE.currentPlayer === PLAYER_1 ? PLAYER_2 : PLAYER_1;

  ResetTimer();

  UpdateGameUI();
}

/* ========================================
 * WINNER
 * ======================================== */

/**
 * Check whether current move wins.
 *
 * @param {number} x
 * @param {number} y
 * @param {number} value
 * @returns {boolean}
 */
function CheckWinner(x, y, value) {
  for (const [dx, dy] of DIRECTIONS) {
    const positive = GetDirectionCells(x, y, dx, dy, value);

    const negative = GetDirectionCells(x, y, -dx, -dy, value);

    /*
     * Put cells into left-to-right /
     * top-to-bottom order.
     */
    negative.reverse();

    const cells = [...negative, [x, y], ...positive];

    /*
     * Gomoku = 5 or more.
     */
    if (cells.length >= 5) {
      STATE.winningCells = cells;

      return true;
    }
  }

  STATE.winningCells = [];

  return false;
}

/**
 * Get consecutive cells.
 *
 * @param {number} x
 * @param {number} y
 * @param {number} dx
 * @param {number} dy
 * @param {number} value
 * @returns {Array<Array<number>>}
 */
function GetDirectionCells(x, y, dx, dy, value) {
  const cells = [];

  let currentX = x + dx;

  let currentY = y + dy;

  while (
    IsValidPosition(currentX, currentY) &&
    GetCell(currentX, currentY) === value
  ) {
    cells.push([currentX, currentY]);

    currentX += dx;

    currentY += dy;
  }

  return cells;
}

/**
 * Re-render winning cells.
 */
function RenderWinningCells() {
  STATE.winningCells.forEach(([x, y]) => {
    RenderCell(x, y);
  });
}

/**
 * Check board full.
 *
 * @returns {boolean}
 */
function IsBoardFull() {
  return STATE.board.every(row => row.every(value => value !== 0));
}

/* ========================================
 * PLAYERS
 * ======================================== */

/**
 * Set player.
 *
 * @param {number} player
 * @param {object} data
 * @returns {boolean}
 */
function SetPlayer(player, data) {
  if (player !== PLAYER_1 && player !== PLAYER_2) {
    return false;
  }

  if (!data || typeof data !== 'object') {
    return false;
  }

  STATE.players[player] = {
    id: data.id ?? null,

    name: data.name ?? `Player ${player}`,

    avatar: data.avatar ?? null,
  };

  RenderPlayer(player);

  return true;
}

/**
 * Remove player.
 *
 * @param {number} player
 * @returns {boolean}
 */
function RemovePlayer(player) {
  if (player !== PLAYER_1 && player !== PLAYER_2) {
    return false;
  }

  STATE.players[player] = null;

  RenderPlayer(player);

  return true;
}

/**
 * Get player.
 *
 * @param {number} player
 * @returns {object|null}
 */
function GetPlayer(player) {
  return STATE.players[player] ?? null;
}

/**
 * Render all players.
 */
function RenderPlayers() {
  RenderPlayer(PLAYER_1);

  RenderPlayer(PLAYER_2);
}

/**
 * Render player.
 *
 * @param {number} player
 */
function RenderPlayer(player) {
  const element = DOM.players[player];

  if (!element) {
    return;
  }

  const data = STATE.players[player];

  const avatar = element.querySelector('.avatar');

  const name = element.querySelector('.player-name');

  const role = element.querySelector('.player-role');

  /*
   * Active turn.
   */
  element.classList.toggle(
    'active',
    !STATE.gameOver && STATE.currentPlayer === player
  );

  /*
   * Empty player slot.
   */
  if (!data) {
    avatar.textContent = '-';

    avatar.style.backgroundImage = '';

    name.textContent = 'Waiting for player...';

    role.textContent =
      player === PLAYER_1 ? 'Player · Black' : 'Player · White';

    return;
  }

  /*
   * Avatar.
   */
  if (data.avatar) {
    avatar.textContent = '';

    avatar.style.backgroundImage = `url("${data.avatar}")`;
  } else {
    avatar.style.backgroundImage = '';

    avatar.textContent = data.name.charAt(0).toUpperCase();
  }

  /*
   * Name.
   */
  name.textContent = data.name;

  /*
   * Role.
   */
  role.textContent = player === PLAYER_1 ? 'Owner · Black' : 'Player · White';
}

/* ========================================
 * TIMER
 * ======================================== */

/**
 * Start timer.
 */
function StartTimer() {
  StopTimer();

  if (STATE.gameOver) {
    return;
  }

  STATE.timerId = window.setInterval(() => {
    if (STATE.gameOver) {
      return;
    }

    STATE.remainingTime -= 1;

    UpdateTimer();

    if (STATE.remainingTime <= 0) {
      HandleTimeout();
    }
  }, 1000);

  UpdateTimer();
}

/**
 * Stop timer.
 */
function StopTimer() {
  if (STATE.timerId === null) {
    return;
  }

  window.clearInterval(STATE.timerId);

  STATE.timerId = null;
}

/**
 * Reset timer.
 */
function ResetTimer() {
  StopTimer();

  STATE.remainingTime = STATE.turnTime;

  UpdateTimer();

  if (!STATE.gameOver) {
    StartTimer();
  }
}

/**
 * Timeout.
 */
function HandleTimeout() {
  StopTimer();

  STATE.gameOver = true;

  STATE.winner = STATE.currentPlayer === PLAYER_1 ? PLAYER_2 : PLAYER_1;

  UpdateGameUI();
}

/**
 * Update timer.
 */
function UpdateTimer() {
  const totalSeconds = Math.max(0, STATE.remainingTime);

  const minutes = Math.floor(totalSeconds / 60);

  const seconds = totalSeconds % 60;

  DOM.timer.textContent =
    `${String(minutes).padStart(2, '0')}:` +
    `${String(seconds).padStart(2, '0')}`;

  DOM.timer.classList.toggle('warning', totalSeconds <= 10);
}

/* ========================================
 * UI
 * ======================================== */

function UpdateGameUI() {
  UpdateBoardSizeUI();

  UpdateTurnUI();

  UpdateTimer();

  RenderPlayers();
}

/**
 * Update board size.
 */
function UpdateBoardSizeUI() {
  DOM.boardSizeBadge.textContent = `${STATE.size} × ${STATE.size}`;
}

/**
 * Update turn.
 */
function UpdateTurnUI() {
  if (STATE.gameOver) {
    /*
     * Draw.
     */
    if (!STATE.winner) {
      DOM.turnText.textContent = 'Draw';

      DOM.turnStone.classList.remove('white');

      return;
    }

    /*
     * Winner.
     */
    const winner = STATE.players[STATE.winner];

    DOM.turnText.textContent = winner?.name ?? `Player ${STATE.winner}`;

    DOM.turnStone.classList.toggle('white', STATE.winner === PLAYER_2);

    return;
  }

  /*
   * Current turn.
   */
  const isBlack = STATE.currentPlayer === PLAYER_1;

  DOM.turnText.textContent = isBlack ? "Black's turn" : "White's turn";

  DOM.turnStone.classList.toggle('white', !isBlack);
}

/* ========================================
 * SETTINGS
 * ======================================== */

/**
 * Open settings.
 */
function OpenSettings() {
  DOM.settingsModal.classList.add('open');
}

/**
 * Close settings.
 */
function CloseSettings() {
  DOM.settingsModal.classList.remove('open');
}

/**
 * Select setting.
 *
 * @param {HTMLElement} option
 */
function SelectOption(option) {
  const group = option.closest('.options');

  if (!group) {
    return;
  }

  group.querySelectorAll('.option').forEach(item => {
    item.classList.toggle('selected', item === option);
  });
}

/**
 * Get selected value.
 *
 * @param {string} setting
 * @returns {number}
 */
function GetSettingValue(setting) {
  const group = document.querySelector(`[data-setting="${setting}"]`);

  const selected = group?.querySelector('.option.selected');

  if (!selected) {
    return 0;
  }

  return Number(selected.dataset.value);
}

/**
 * Create game from settings.
 */
function HandleCreateGame() {
  const boardSize = GetSettingValue('board-size');

  const turnTime = GetSettingValue('turn-time');

  if (!boardSize || !turnTime) {
    return;
  }

  STATE.turnTime = turnTime;

  NewGame(boardSize);

  CloseSettings();
}

/* ========================================
 * EVENTS
 * ======================================== */

function BindEvents() {
  /*
   * Board.
   */
  DOM.board.addEventListener('click', HandleBoardClick);

  /*
   * Settings.
   */
  DOM.settingsButton.addEventListener('click', OpenSettings);

  DOM.closeSettings.addEventListener('click', CloseSettings);

  DOM.cancelSettings.addEventListener('click', CloseSettings);

  DOM.createGame.addEventListener('click', HandleCreateGame);

  /*
   * Click outside modal.
   */
  DOM.settingsModal.addEventListener('click', event => {
    if (event.target === DOM.settingsModal) {
      CloseSettings();
    }
  });

  /*
   * Setting options.
   */
  DOM.settingsModal.addEventListener('click', event => {
    const option = event.target.closest('.option');

    if (!option) {
      return;
    }

    SelectOption(option);
  });
}

/**
 * Handle board click.
 *
 * @param {MouseEvent} event
 */
function HandleBoardClick(event) {
  const cell = event.target.closest('.board-cell');

  if (!cell) {
    return;
  }

  const x = Number(cell.dataset.x);

  const y = Number(cell.dataset.y);

  PlayMove(x, y);
}

/* ========================================
 * START
 * ======================================== */

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', Init, {
    once: true,
  });
} else {
  Init();
}
