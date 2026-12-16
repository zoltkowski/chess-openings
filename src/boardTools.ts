import { Chess, type Move } from 'chess.js';
import { read, write } from '@lichess-org/chessground/fen';
import type { Key } from '@lichess-org/chessground/types';

// Only Chessground sees the filtered placement. Legal moves and engines still
// use the full position, and no invisible piece can be picked up on the board.
export function pawnPlacement(fen: string) {
  const pieces = read(fen);
  for (const [square, piece] of pieces) {
    if (piece.role !== 'pawn') pieces.delete(square);
  }
  return write(pieces);
}

export type AnalysisScratchPosition = {
  fen: string;
  lastMove: [Key, Key] | null;
  playerMoves?: string[];
  enginePreview?: { previous: AnalysisScratchPosition | null; origin: AnalysisScratchPosition | null };
  nullVariation?: NullVariation;
};

// This line is deliberately separate from MoveTree. It can start at any
// displayed position, including an engine preview or a read-only repertoire.
type VariationMove = {
  before: string;
  fen: string;
  san: string;
  lastMove: [Key, Key] | null;
};

type NullVariation = {
  origin: AnalysisScratchPosition | null;
  moves: VariationMove[];
  index: number;
  displacedMoves?: VariationMove[];
};

export function variationPosition(line: NullVariation, index: number): AnalysisScratchPosition | null {
  const move = line.moves[index];
  if (!move) return line.origin;
  return { fen: move.fen, lastMove: move.lastMove, nullVariation: { ...line, index } };
}

export function appendVariationMove(position: AnalysisScratchPosition | null, move: Move): AnalysisScratchPosition {
  const line = position?.nullVariation;
  const moves = line ? line.moves.slice(0, line.index + 1) : [];
  // chess.js represents a pass using dummy a8-a8 coordinates. Never highlight them.
  const lastMove: [Key, Key] | null = move.san === '--' ? null : [move.from, move.to];
  // A second pass also restores the continuation if we were browsing a line.
  const displacedMoves = !lastMove && line && moves.length < line.moves.length ? line.moves : undefined;
  moves.push({ before: move.before, fen: move.after, san: move.san, lastMove });
  return {
    fen: move.after,
    lastMove,
    nullVariation: { origin: line ? line.origin : position, moves, index: moves.length - 1, displacedMoves },
  };
}

export function undoVariationMove(line: NullVariation) {
  const moves = line.displacedMoves && line.index === line.moves.length - 1
    ? line.displacedMoves : line.moves.slice(0, line.index);
  return variationPosition({ ...line, moves, displacedMoves: undefined }, line.index - 1);
}

export function toggleNullMove(fen: string, position: AnalysisScratchPosition | null) {
  // Two passes would advance the clocks and lose any en passant right.
  // Instead, remove the first one and restore the exact previous position.
  if (position?.nullVariation && !position.lastMove) return undoVariationMove(position.nullVariation);
  return appendVariationMove(position, new Chess(fen).move(null));
}

// Threats use a fresh, one-ply pass, even when viewing a null-move variation.
// The engine must never receive a position with the inactive king in check.
export function threatPositionFen(fen: string): string | null {
  const chess = new Chess(fen);
  return chess.isCheck() ? null : chess.move(null).after;
}

// Compare only exact Stockfish scores from the same search depth. A forced
// mate is comparable only with another mate at the same distance.
export function equivalentThreats(lines: { bestMove: string; cp?: number; mate?: number }[]) {
  const best = lines[0];
  if (!best) return [];
  return lines.filter((line, index) => index === 0 || (best.cp !== undefined
    ? line.cp !== undefined && Math.abs(best.cp - line.cp) <= 10
    : best.mate !== undefined && line.mate === best.mate)).map(line => line.bestMove);
}
