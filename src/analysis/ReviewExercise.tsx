import { useEffect, useRef, useState, type ComponentType } from 'react';
import { Chess, type Move } from 'chess.js';
import type { Key } from '@lichess-org/chessground/types';
import type { GameAnalysisMoveResult } from '../App';
import type { ExerciseCheck } from './exerciseModel';
import './ReviewExercise.css';

export type ExerciseBoardProps = {
  fen: string;
  orientation: 'white' | 'black';
  readOnly: boolean;
  lastMove?: [Key, Key];
  onMove: (from: Key, to: Key) => void;
};

type Props = {
  fen: string;
  result: GameAnalysisMoveResult;
  Board: ComponentType<ExerciseBoardProps>;
  checkMove: (uci: string, signal: AbortSignal) => Promise<ExerciseCheck>;
  onReview: () => void;
};

const uci = (move: Move) => `${move.from}${move.to}${move.promotion ?? ''}`;
const pieces = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

function continuation(fen: string, first: string, pv?: string) {
  const chess = new Chess(fen);
  const moves = pv?.trim().split(/\s+/) ?? [];
  const line = moves[0] === first ? moves : [first];
  const positions: { fen: string; move: Move }[] = [];
  for (const token of line.slice(0, 6)) {
    try {
      const move = chess.move(token);
      positions.push({ fen: chess.fen(), move });
    } catch { break; }
  }
  return positions;
}

export function ReviewExercise({ fen, result, Board, checkMove, onReview }: Props) {
  const [attempt, setAttempt] = useState<{ move: Move; check: ExerciseCheck | null } | null>(null);
  const [promotion, setPromotion] = useState<Move[]>([]);
  const [hint, setHint] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [ply, setPly] = useState(0);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  const chess = new Chess(fen);
  const legal = chess.moves({ verbose: true });
  const solution = legal.find(move => uci(move) === result.bestMoveUci);
  if (!solution) return <p>This position has no saved solution.</p>;
  const solutionVisible = revealed || attempt?.check?.verdict === 'accepted';
  const shownMove = revealed ? solution : attempt?.move;
  const line = shownMove ? continuation(fen, uci(shownMove), revealed ? result.bestPv : attempt?.check?.pv) : [];
  const position = line[ply - 1];
  const checking = Boolean(attempt && !attempt.check);
  const tryMove = async (move: Move) => {
    if (controller.current) return;
    setPromotion([]);
    setPly(1);
    if (uci(move) === uci(solution)) {
      setAttempt({ move, check: { verdict: 'accepted', pv: result.bestPv } });
      return;
    }
    const request = new AbortController();
    controller.current = request;
    setAttempt({ move, check: null });
    let check: ExerciseCheck;
    try { check = await checkMove(uci(move), request.signal); }
    catch { check = { verdict: 'unavailable' }; }
    finally { controller.current = null; }
    if (!request.signal.aborted) setAttempt({ move, check });
  };
  const message = revealed ? `Stockfish suggests ${solution.san}.` : checking ? 'Checking your move…'
    : attempt?.check?.verdict === 'accepted' ? `${attempt.move.san} is a strong move.`
    : attempt?.check?.verdict === 'retry' ? `${attempt.move.san} gives up too much. Try again or step through the reply.`
    : attempt ? `Stockfish could not confirm ${attempt.move.san}. You can try another move.` : null;

  return (
    <div className="review-exercise">
      <p className="review-exercise-prompt">{result.mover === 'white' ? 'White' : 'Black'} to move. {(result.lossPoints ?? 0) >= 5 ? 'Find a better move.' : 'Find a strong move.'}</p>
      <Board fen={position?.fen ?? fen} orientation={result.mover} readOnly={Boolean(attempt || revealed || promotion.length)}
        lastMove={position ? [position.move.from, position.move.to] : undefined}
        onMove={(from, to) => {
          const choices = legal.filter(move => move.from === from && move.to === to);
          if (choices.length === 1) void tryMove(choices[0]);
          else if (choices.length > 1) setPromotion(choices);
        }} />
      {promotion.length > 0 && <div className="review-exercise-actions" role="group" aria-label="Promote to">
        {promotion.map(move => <button key={move.promotion} type="button" onClick={() => void tryMove(move)}>{pieces[move.promotion!]}</button>)}
        <button type="button" onClick={() => setPromotion([])}>Cancel</button>
      </div>}
      {message && <p role="status">{message}</p>}
      {hint > 0 && !attempt && !revealed && <p role="status">{hint === 1 ? `Look at the ${pieces[solution.piece]} on ${solution.from}.` : `Look at ${solution.to} as a destination.`}</p>}
      {line.length > 1 && !checking && <div className="review-exercise-actions" role="group" aria-label="Continuation">
        <button type="button" disabled={ply === 0} onClick={() => setPly(ply - 1)}>Previous move</button>
        <span aria-live="polite">{position?.move.san ?? 'Start position'}</span>
        <button type="button" disabled={ply === line.length} onClick={() => setPly(ply + 1)}>Next move</button>
      </div>}
      {!promotion.length && <div className="review-exercise-actions">
        {attempt && !checking && !solutionVisible && <button type="button" onClick={() => { setPly(0); setAttempt(null); }}>Try again</button>}
        {!attempt && !revealed && hint < 2 && <button type="button" onClick={() => setHint(hint + 1)}>{hint ? 'More help' : 'Hint'}</button>}
        {!revealed && !checking && <button type="button" onClick={() => { setRevealed(true); setPly(1); }}>{solutionVisible ? 'Stockfish line' : 'Show solution'}</button>}
        {solutionVisible && <button type="button" onClick={onReview}>Review in game</button>}
      </div>}
    </div>
  );
}
