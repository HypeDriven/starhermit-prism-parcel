import { BOARD_SIZE, PIECES, createRng, emptyBoard, pieceById } from './rules.js';

// Each entry specifies the rows or columns prepared by the puzzle and the
// pieces used to finish them. Extra pieces can be left over when the goal is met.
const LINE_PARCELS = [
  { id: 'crossroads', name: 'Crossroads', lines: [['row', 4], ['col', 4]], pieces: [['dot', 4, 4], ['domino-h', 2, 0], ['bar3-v', 6, 7]] },
  { id: 'twin-bays', name: 'Twin Bays', lines: [['row', 2], ['row', 7]], pieces: [['domino-h', 2, 1], ['domino-h', 7, 6], ['dot', 5, 5]] },
  { id: 'locks', name: 'Vertical Locks', lines: [['col', 2], ['col', 7]], pieces: [['bar3-v', 1, 2], ['domino-v', 6, 7], ['l3-a', 5, 4]] },
  { id: 'corner-arc', name: 'Corner Arc', lines: [['row', 3], ['col', 6]], pieces: [['bar3-v', 0, 6], ['l3-c', 3, 5], ['dot', 8, 8]] },
  { id: 'frost-stair', name: 'Frost Stair', lines: [['row', 5], ['row', 6]], pieces: [['sq2', 5, 4], ['domino-h', 5, 0], ['bar3-h', 6, 7]] },
  { id: 'double-crown', name: 'Double Crown', lines: [['row', 7], ['col', 2]], pieces: [['domino-v', 3, 2], ['t4-u', 7, 1], ['dot', 1, 6]] },
  { id: 'three-pillars', name: 'Three Pillars', lines: [['col', 1], ['col', 5], ['col', 8]], pieces: [['bar4-v', 3, 1], ['domino-v', 6, 5], ['bar3-v', 1, 8]] },
  { id: 'grand-lock', name: 'Grand Lock', lines: [['row', 2], ['row', 3], ['row', 4]], pieces: [['sq3', 2, 4], ['l3-b', 3, 0], ['domino-h', 2, 7]] },
];

export const PICTURES = [
  { id: 'lantern', name: 'Lantern', pieces: [['sq3', 3, 3], ['bar3-h', 6, 3], ['dot', 2, 4]] },
  { id: 'signal-flag', name: 'Signal Flag', pieces: [['l4-f', 3, 3], ['domino-v', 5, 3], ['bar3-h', 6, 4]] },
  { id: 'key', name: 'Key', pieces: [['sq2', 4, 2], ['bar4-h', 4, 4], ['domino-v', 5, 7]] },
].map((recipe, i) => parcel(recipe, 2200 + i));

const CONTRACT_PLAN = [
  [LINE_PARCELS[0], { type: 'score', target: 210 }],
  [LINE_PARCELS[3], { type: 'lines', target: 2 }],
  [LINE_PARCELS[4], { type: 'score', target: 220 }],
  [LINE_PARCELS[6], { type: 'lines', target: 3 }],
  [LINE_PARCELS[7], { type: 'score', target: 320 }],
  [{ id: 'corner-relay', name: 'Corner Relay', lines: [['row', 5], ['col', 7]],
    pieces: [['bar3-v', 2, 7], ['l3-c', 5, 6], ['dot', 8, 1]] }, { type: 'score', target: 215 }],
];

export const CONTRACTS = CONTRACT_PLAN.map(([recipe, goal], i) => parcel(recipe, 1100 + i, goal));

function parcel(recipe, seed, goal = null) {
  const solution = recipe.pieces.map(([, row, col], slot) => ({ type: 'place', slot, row, col }));
  const targets = new Set();
  for (const [type, row, col] of recipe.pieces) {
    for (const [dr, dc] of pieceById(type).cells) targets.add((row + dr) * BOARD_SIZE + col + dc);
  }
  const board = emptyBoard();
  if (recipe.lines) {
    recipe.lines.forEach(([axis, index], line) => {
      for (let n = 0; n < BOARD_SIZE; n++) {
        const [r, c] = axis === 'row' ? [index, n] : [n, index];
        if (!targets.has(r * BOARD_SIZE + c)) board[r][c] = (line + 1) % 6 + 1;
      }
    });
  }
  const picture = recipe.lines ? null : board.map((row, r) => row.map((_, c) => targets.has(r * BOARD_SIZE + c)));
  const offer = recipe.pieces.map(([piece], i) => ({ piece, hue: (i + seed) % 6 }));
  return {
    id: recipe.id, name: recipe.name, solution,
    options: { seed, maxTier: 2, board, offer, picture, moveLimit: null,
      goal: goal || (picture ? { type: 'picture', target: targets.size } : { type: 'lines', target: recipe.lines.length }) },
  };
}

const DAY = 86400000;
const dayOf = date => Math.floor(Date.parse(date + 'T00:00:00Z') / DAY);
const cycle = (x, count) => ((x % count) + count) % count;

/** Each UTC date opens the same curated, finite tray for every player. */
export function dailyParcel(date, seed) {
  const recipe = LINE_PARCELS[cycle(dayOf(date), LINE_PARCELS.length)];
  const out = parcel(recipe, seed);
  return { ...out, id: `daily-${date}` };
}

/** Generate four different finish lines for a shared Monday–Sunday pack. */
export function weeklyParcels(date) {
  const day = dayOf(date);
  const monday = day - cycle(day + 3, 7);
  const weekNumber = Math.floor((monday + 3) / 7);
  const week = new Date(monday * DAY).toISOString().slice(0, 10);
  const rng = createRng(0x50524953 ^ weekNumber);
  const puzzles = Array.from({ length: 4 }, (_, ordinal) => {
    const from = LINE_PARCELS[cycle(weekNumber, 2) + ordinal * 2];
    const vertical = rng.int(2) === 0;
    const lines = from.lines.map(([axis, n]) => [axis, (axis === 'row') === vertical ? BOARD_SIZE - 1 - n : n]);
    const pieces = from.pieces.map(([piece, r, c]) => {
      const definition = pieceById(piece);
      const span = Math.max(...definition.cells.map((cell) => cell[vertical ? 0 : 1])) + 1;
      const cells = definition.cells.map(([dr, dc]) => vertical ? [span - 1 - dr, dc] : [dr, span - 1 - dc]);
      const mirrored = mirrorPiece(cells);
      return [mirrored, vertical ? BOARD_SIZE - span - r : r, vertical ? c : BOARD_SIZE - span - c];
    });
    const cells = pieces.flatMap(([piece, r, c]) => pieceById(piece).cells.map(([dr, dc]) => [r + dr, c + dc]));
    const shifts = [0, 1].map((axis) => {
      const coordinates = cells.map((cell) => cell[axis]);
      const min = Math.min(...coordinates), max = Math.max(...coordinates);
      return rng.int(BOARD_SIZE - (max - min)) - min;
    });
    const seed = rng.int(0x7fffffff) + 1;
    return parcel({ ...from, id: `${week}-${ordinal + 1}`,
      lines: lines.map(([axis, n]) => [axis, n + shifts[axis === 'row' ? 0 : 1]]),
      pieces: pieces.map(([id, r, c]) => [id, r + shifts[0], c + shifts[1]]) }, seed);
  });
  return { week, puzzles };
}

function mirrorPiece(cells) {
  const key = (shape) => shape.map((cell) => cell.join(',')).sort().join(';');
  const wanted = key(cells);
  const mirrored = PIECES.find((piece) => key(piece.cells) === wanted);
  if (!mirrored) throw new Error('Weekly puzzle has no mirrored piece');
  return mirrored.id;
}
