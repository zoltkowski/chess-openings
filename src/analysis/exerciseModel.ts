import { Chess } from 'chess.js';
import type { GameAnalysisMoveResult, StockfishEvaluationResult } from '../App';
import { ANALYSIS_CONFIG } from './decisionMetrics';
import { isMateScore, moveLoss, outcomeIndex } from './reportModel';

export type ExerciseCheck = { verdict: 'accepted' | 'retry' | 'unavailable'; pv?: string };

export function canPracticeReviewMove(result: GameAnalysisMoveResult | undefined, fen?: string) {
  if (result?.status !== 'complete' || !result.bestMoveUci || !result.bestScoreText || !fen) return false;
  const legal = new Chess(fen).moves({ verbose: true });
  return legal.length > 1 && legal.some(move => `${move.from}${move.to}${move.promotion ?? ''}` === result.bestMoveUci);
}

export function judgeExerciseAttempt(best: StockfishEvaluationResult, attempt: StockfishEvaluationResult): ExerciseCheck {
  if (!best.hasScore || !attempt.hasScore) return { verdict: 'unavailable' };
  const loss = moveLoss(best.scoreText, best.evalCp, attempt.scoreText, attempt.evalCp, best.wdl, attempt.wdl);
  if (loss === null) return { verdict: 'unavailable' };
  const missedMate = isMateScore(best.scoreText) && outcomeIndex(best.scoreText, null) === 100 && !isMateScore(attempt.scoreText);
  if (missedMate && loss < ANALYSIS_CONFIG.goodLoss) return { verdict: 'unavailable', pv: attempt.pv };
  return { verdict: loss < ANALYSIS_CONFIG.goodLoss ? 'accepted' : 'retry', pv: attempt.pv };
}
