// Focused regression checks; compile TS in memory and isolate network/neural inference.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { Chess } from 'chess.js';
import ts from 'typescript';

process.on('uncaughtException', error => {
  console.error(String(error.stack ?? error).replace(/data:text\/javascript;base64,[A-Za-z0-9+/=]+/g, '[compiled module]'));
  process.exitCode = 1;
});

const compiled = new Map();
const url = text => `data:text/javascript;base64,${Buffer.from(text).toString('base64')}`;
function moduleUrl(file) {
  file = resolve(file);
  if (compiled.has(file)) return compiled.get(file);
  let source = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
  source = source.replace(/from ['"]([^'"]+)['"]/g, (_, specifier) => {
    const dependency = specifier.endsWith('/maiaEngine')
      ? url('export const evaluateMaiaPosition = (...args) => globalThis.analysisTestMaia(...args);')
      : specifier.startsWith('.') ? moduleUrl(resolve(dirname(file), `${specifier}.ts`)) : import.meta.resolve(specifier);
    return `from ${JSON.stringify(dependency)}`;
  });
  const result = url(source); compiled.set(file, result); return result;
}
const { pawnPlacement, toggleNullMove, appendVariationMove, variationPosition, undoVariationMove, threatPositionFen, equivalentThreats } =
  await import(moduleUrl('src/boardTools.ts'));
assert.deepEqual(equivalentThreats([{ bestMove: 'e7e5', cp: -20 }, { bestMove: 'c7c5', cp: -30 },
  { bestMove: 'd7d5', cp: -31 }]), ['e7e5', 'c7c5']);
assert.deepEqual(equivalentThreats([{ bestMove: 'a', mate: 2 }, { bestMove: 'b', mate: 2 },
  { bestMove: 'c', mate: 3 }, { bestMove: 'd', cp: 900 }]), ['a', 'b']);
{
  const chess = new Chess();
  const start = chess.fen();
  assert.equal(pawnPlacement(start), '8/pppppppp/8/8/8/8/PPPPPPPP/8');
  const pass = toggleNullMove(start, null);
  assert.equal(pass.fen, start.replace(' w KQkq - 0 1', ' b KQkq - 1 1'));
  assert.equal(threatPositionFen(start), pass.fen);
  assert.equal(threatPositionFen(pass.fen), start.replace(' w KQkq - 0 1', ' w KQkq - 2 2'));
  assert.equal(pass.lastMove, null);
  assert.equal(toggleNullMove(pass.fen, pass), null);
  const reply = appendVariationMove(pass, new Chess(pass.fen).move('e5'));
  assert.deepEqual(reply.lastMove, ['e7', 'e5']);
  const later = toggleNullMove(reply.fen, reply);
  assert.deepEqual(later.nullVariation.moves.map(m => m.san), ['--', 'e5', '--']);
  assert.deepEqual(toggleNullMove(later.fen, later), reply);
  assert.equal(variationPosition(later.nullVariation, 0).fen, pass.fen);
  assert.deepEqual(undoVariationMove(reply.nullVariation), pass);
  const continued = appendVariationMove(reply, new Chess(reply.fen).move('e4'));
  const rewound = variationPosition(continued.nullVariation, 1);
  const alternate = toggleNullMove(rewound.fen, rewound);
  assert.deepEqual(toggleNullMove(alternate.fen, alternate), rewound, 'cancel restores the existing continuation');
  assert.equal(chess.fen(), start, 'the original game is untouched');

  for (const move of ['e4', 'a5', 'e5', 'd5']) chess.move(move);
  const origin = { fen: chess.fen(), lastMove: ['d7', 'd5'], playerMoves: ['d7d5'] };
  assert.match(origin.fen, / w KQkq d6 0 3$/);
  assert.equal(pawnPlacement(origin.fen), '8/1pp1pppp/8/p2pP3/8/8/PPPP1PPP/8');
  const passed = toggleNullMove(origin.fen, origin);
  assert.match(passed.fen, / b KQkq - 1 3$/);
  assert.equal(threatPositionFen(origin.fen), passed.fen, 'threats expire en passant and retain castling');
  assert.equal(chess.fen(), origin.fen, 'threats leave the board and en passant right intact');
  assert.equal(toggleNullMove(passed.fen, passed), origin, 'restore preview, clocks and en passant');
  chess.move('exd6');
  chess.move('Qxd6');
  chess.move('Bb5+');
  assert(chess.isCheck());
  assert.equal(threatPositionFen(chess.fen()), null);
  assert.throws(() => toggleNullMove(chess.fen(), null), /check/i);
}
// Analysis remembers the explored branch without promoting it to the main line.
{
  const { buildMoveLine } = await import(moduleUrl('src/repertoireMoves.ts'));
  const root = { id: 'root', parentId: null, fen: new Chess().fen(), moveSan: null, moveUci: null, children: [] };
  const nodes = { root };
  const add = (parent, san) => {
    const move = new Chess(parent.fen).move(san);
    parent.children.push(san);
    return nodes[san] = { id: san, parentId: parent.id, fen: move.after, moveSan: san, moveUci: move.lan, children: [] };
  };
  const e4 = add(root, 'e4');
  const e5 = add(e4, 'e5');
  const bc4 = add(e5, 'Bc4');
  const c5 = add(e4, 'c5');
  const nf3 = add(c5, 'Nf3');
  const nc3 = add(c5, 'Nc3');
  const nc6 = add(nc3, 'Nc6');
  const tree = { rootId: root.id, nodes, nextId: 8 };
  const original = structuredClone(tree);
  const main = [root, e4, e5, bc4];
  assert.deepEqual(buildMoveLine(tree), main);
  const prefix = [root, e4, c5, nc3];
  const branch = buildMoveLine(tree, prefix, main);
  assert.deepEqual(branch, [...prefix, nc6], 'a nested selection continues from its own position');
  const back = buildMoveLine(tree, [root, e4], branch);
  assert.deepEqual(back, branch, 'rewinding across both forks keeps the current variation');
  assert.deepEqual(buildMoveLine(tree, back.slice(0, 3), back), branch, 'forward revisits the nested variation');
  assert.deepEqual(buildMoveLine(tree, [root, e4, e5], branch), main, 'switching siblings drops the unrelated continuation');

  const earlier = { ...tree, nodes: { ...nodes, c5: { ...c5, children: [nf3.id] } } };
  delete earlier.nodes.Nc3;
  delete earlier.nodes.Nc6;
  const earlierPrefix = [root, e4, earlier.nodes.c5];
  assert.deepEqual(buildMoveLine(earlier, earlierPrefix, branch), [...earlierPrefix, nf3], 'deleting a branch falls back to main');
  const replacement = new Chess(c5.fen).move('d4');
  const reused = { ...tree, nodes: { ...earlier.nodes, c5, Nc3: { ...nc3, moveSan: 'd4', moveUci: replacement.lan,
    fen: replacement.after, children: [] } } };
  assert.deepEqual(buildMoveLine(reused, [root, e4], branch), [root, e4, c5, nf3], 'after undo, a recycled ID is a different move');
  assert.deepEqual(tree, original, 'following branches preserves sibling order and the original nodes');
}
const { classifyRatingSignal, compareMaiaLevels } = await import(moduleUrl('src/analysis/performanceModel.ts'));
const { moveLoss, buildReport } = await import(moduleUrl('src/analysis/reportModel.ts'));
const { playerScoreForWhite } = await import(moduleUrl('src/analysis/playerRepertoire.ts'));
for (const [score, white, black] of [
  ['+1.25', '+1.25', '-1.25'], ['-0.75', '-0.75', '+0.75'],
  ['+0.00', '+0.00', '+0.00'], ['+M3', '+M3', '-M3'], ['-M4', '-M4', '+M4'], ['M0', 'M0', 'M0'],
]) {
  assert.equal(playerScoreForWhite(score, 'white'), white);
  assert.equal(playerScoreForWhite(score, 'black'), black);
}
const { profileLevels } = await import(moduleUrl('src/analysis/decisionMetrics.ts'));
const { indexPlayerGameHistory, playerGameHistoryStart, playerHistoryCovers, playerRepertoireDeviations,
  preprocessPlayerGameHistory, syncPlayerGameHistory } =
  await import(moduleUrl('src/analysis/playerGameHistory.ts'));
{
  const signal = new AbortController().signal;
  const chess = new Chess();
  const start = chess.fen().split(' ', 4).join(' ');
  chess.move('e4');
  const afterE4 = chess.fen().split(' ', 4).join(' ');
  const now = Date.now();
  const game = { id: 'lichess:saved', source: 'lichess', account: 'test', createdAt: now - 2_000, color: 'white', speed: 'blitz', rated: true,
    winner: 'black', moves: 'Nf3 Nf6 Ng1 Ng8 e4 e5' };
  const legacy = { syncedAt: now - 1_000, games: [{ ...game, id: 'expired', createdAt: 1 }, game] };
  const positions = new Set([start]);
  const prepared = structuredClone(await preprocessPlayerGameHistory(legacy, positions, signal));
  assert(playerHistoryCovers(prepared, positions));
  assert(!playerHistoryCovers(prepared, [afterE4]), 'a position added to the repertoire needs backfill');
  const exported = { ...game, id: 'saved', variant: 'standard', status: 'mate', players: { white: { user: { id: 'test' } } } };
  const imported = await syncPlayerGameHistory('test', prepared, signal, async () => new Response([
    JSON.stringify(exported),
    JSON.stringify({ ...exported, id: 'new', createdAt: now, winner: 'white', moves: 'e4 c5' }),
  ].join('\n')));
  assert.equal(imported.games[0], prepared.games[1], 'overlapping exports retain unchanged games');
  const played = [];
  const play = Chess.prototype.move;
  Chess.prototype.move = function (move, ...options) {
    played.push(move);
    return play.call(this, move, ...options);
  };
  let updated;
  try {
    updated = await preprocessPlayerGameHistory(imported, positions, signal, prepared);
  } finally {
    Chess.prototype.move = play;
  }
  assert(played.includes('e4') && !played.includes('Nf3'), 'only new games are replayed during an incremental sync');
  const query = await indexPlayerGameHistory(updated, positions, 'white', ['blitz'], ['rated'], signal, false);
  const result = query(start);
  assert.equal(result.black, 1);
  assert.equal(result.white, 1);
  assert.deepEqual(result.recentGames.map(({ id, uci }) => [id, uci]), [['lichess:new', 'e2e4'], ['lichess:saved', 'g1f3']]);
  assert.equal(query(start, { until: '2000-01' }).moves.length, 0);
  const expanded = await preprocessPlayerGameHistory(updated, new Set([start, afterE4]), signal);
  const replies = await indexPlayerGameHistory(expanded, new Set([afterE4]), 'white', [], [], signal, false);
  assert.deepEqual(replies(afterE4).moves.map(({ san }) => san), ['e5', 'c5']);
  const repertoire = [[start, new Set(['e2e4'])], [afterE4, new Set()]];
  assert.deepEqual([...playerRepertoireDeviations(expanded, repertoire, 'white', ['blitz'], ['rated'], now - 3_000)],
    [[start, ['g1f3']]], 'only the player’s own moves outside the loaded repertoire are marked');
  assert.equal(playerRepertoireDeviations(expanded, repertoire, 'white', [], [], now - 1_000).size, 0);
  assert.deepEqual(query(start, { sinceTimestamp: now - 1_000 }).moves.map(move => move.uci), ['e2e4']);
  assert.equal(playerGameHistoryStart(Date.UTC(2024, 2, 31), 1), Date.UTC(2024, 1, 29));
  assert.equal(playerGameHistoryStart(Date.UTC(2024, 1, 29)), Date.UTC(2023, 1, 28));
}
// Chess.com monthly archives retain completed losses and distinguish live/daily IDs.
{
  const { syncChessComHistory } = await import(moduleUrl('src/analysis/chessComHistory.ts'));
  const signal = new AbortController().signal;
  const now = new Date();
  const month = now.toISOString().slice(0, 7).replace('-', '/');
  const archive = `https://api.chess.com/pub/player/test/games/${month}`;
  const game = { pgn: '[Event "test"]\n[Result "0-1"]\n\n1. e4 e5 0-1', end_time: Math.floor(Date.now() / 1000),
    rules: 'chess', time_class: 'blitz', rated: true, white: { username: 'Test', result: 'abandoned', rating: 1200 },
    black: { username: 'opponent', result: 'win', rating: 1250 } };
  const requests = [];
  const checkpoints = [];
  const history = await syncChessComHistory('test', null, signal, async url => {
    requests.push(url);
    return Response.json(url.endsWith('/archives') ? { archives: [archive] } : { games: [
      { ...game, url: 'https://www.chess.com/game/live/123' },
      { ...game, url: 'https://www.chess.com/game/daily/123' },
      { ...game, url: 'https://www.chess.com/game/live/124', white: { ...game.white, result: 'aborted' } },
    ] });
  }, async value => checkpoints.push(value));
  assert.equal(requests.length, 2);
  assert.equal(checkpoints.length, 1);
  assert.equal(history.games.length, 2);
  assert.equal(new Set(history.games.map(entry => entry.id)).size, 2);
  assert(history.games.every(entry => entry.source === 'chesscom' && entry.account === 'test' && entry.winner === 'black'));
  const previousDate = new Date(Date.now());
  previousDate.setUTCDate(1);
  previousDate.setUTCMonth(previousDate.getUTCMonth() - 2);
  const oldMonth = previousDate.toISOString().slice(0, 7).replace('-', '/');
  const oldArchive = `https://api.chess.com/pub/player/test/games/${oldMonth}`;
  let checkpoint;
  const oldGame = { ...game, end_time: Math.floor(previousDate.getTime() / 1000), url: 'https://www.chess.com/game/live/old' };
  await assert.rejects(syncChessComHistory('test', null, signal, async url => {
    if (url.endsWith('/archives')) return Response.json({ archives: [oldArchive, archive] });
    if (url === oldArchive) return Response.json({ games: [oldGame] });
    throw new Error('temporary failure');
  }, async value => { checkpoint = value; }), /temporary failure/);
  assert.equal(checkpoint.games.length, 1, 'completed month is saved on later failure');
  const resumedRequests = [];
  const resumed = await syncChessComHistory('test', checkpoint, signal, async url => {
    resumedRequests.push(url);
    return Response.json(url.endsWith('/archives') ? { archives: [oldArchive, archive] } : { games: [game] });
  }, async () => {});
  assert(!resumedRequests.includes(oldArchive), 'resume skips the saved old month');
  assert.equal(resumed.games.length, 1, 'checkpointed game survives recovery');
}
const samples = (probabilities, levels = [1400,1800,2200]) => probabilities.map((probability,i) => ({rating:levels[i],probability}));
const row = probabilities => ({ mover:'white',status:'complete',maiaStatus:'complete',lossPoints:0,
  decisionWeight:1,significanceScore:1,profileProbabilities:samples(probabilities) });
assert.equal(classifyRatingSignal(samples([.1,.8,.2]),1800).direction,'non-monotonic');
for (const anchor of [1100,1200,1800,2900,3000]) {
  const levels = profileLevels(anchor);
  assert(levels.length>=4 && levels.length<=7); assert.equal(new Set(levels).size,levels.length);
  assert(levels.includes(anchor)); assert(levels.every(n => n>=1100 && n<=3000));
  assert.equal(classifyRatingSignal(samples(levels.map((_,i)=>.1+.5*i/(levels.length-1)),levels),anchor).direction,'upward');
}
assert.equal(classifyRatingSignal(samples([.1,.8,.1]),1800).direction,'non-monotonic');
assert.equal(classifyRatingSignal(samples([.01,.03,.08]),1800).direction,'upward','rare accurate choices can carry a signal');
const strongRows=Array.from({length:10},()=>({...row([.01,.05,.2]),maiaAnchorElo:1800}));
const profile=compareMaiaLevels(strongRows,'white',1800);
assert.equal(profile.rating,2200); assert.equal(profile.atBoundary,true);
assert.equal(compareMaiaLevels(strongRows.slice(0,3),'white',1800).rating,null);
assert.equal(compareMaiaLevels(strongRows.map(r=>({...r,lossPoints:12})),'white',1800).rating,null,'high-level style in a bad move is not strength');
const mixedRows=[...Array.from({length:3},()=>row([.02,.1,.5])),
  {...row([.5,.1,.02]),lossPoints:12},...Array.from({length:6},()=>row([.01,.8,.01]))];
assert.equal(compareMaiaLevels(mixedRows,'white',1800).rating,1800,'fit includes non-monotonic choices instead of selecting upward signals');
assert.equal(compareMaiaLevels(mixedRows,'white',1800).count,10);
assert.equal(compareMaiaLevels(Array.from({length:10},()=>row([.5,.3,.1])),'white',1800).signalCounts.downward,0,'sound decisions cannot become lower-level errors');
assert.equal(moveLoss('+10.00',1000,'+7.00',700,[1000,0,0],[1000,0,0]),0);
assert(moveLoss('+0.60',60,'-1.00',-100,[400,500,100],[100,400,500])>=20);

const { runGameReview } = await import(moduleUrl('src/analysis/gameReview.ts'));
const { judgeExerciseAttempt } = await import(moduleUrl('src/analysis/exerciseModel.ts'));
globalThis.fetch = async () => new Response('',{status:503});
const neuralCalls = [];
globalThis.analysisTestMaia = async input => {
  neuralCalls.push(input);
  const legal = new Chess(input.fen).moves({verbose:true}).map(m=>`${m.from}${m.to}${m.promotion??''}`);
  const played = input.playedMoveUci ?? legal[0];
  const p = (input.eloSelf-1000)/4000;
  return {moves:legal.map(uci=>({uci,probability:uci===played?p:(1-p)/(legal.length-1)})),
    playedMove:{uci:played,probability:p,rank:2},winProbability:.5};
};
const board=new Chess(), path=[{id:'root',fen:'start',moveUci:null,moveSan:null}];
for (const san of ['e4','e5','Nf3','Nc6','Bb5','a6','Ba4','Nf6','O-O','Be7']) {
  const m=board.move(san); path.push({id:String(path.length),fen:board.fen(),moveUci:`${m.from}${m.to}${m.promotion??''}`,moveSan:m.san});
}
const queries=[];
const query=async input=> {
  queries.push(input);
  const legal=new Chess(input.fen).moves({verbose:true});
  const candidates=legal.slice(0,3).map((m,i)=>({uci:`${m.from}${m.to}${m.promotion??''}`,scoreText:'+0.20',evalCp:20,wdl:[300-i*5,600,100+i*5],depth:12}));
  return {scoreText:'+0.20',evalCp:20,wdl:[300,600,100],bestMove:candidates[0]?.uci,pv:candidates[0]?.uci??'',depth:12,nodes:100,hasScore:true,candidates};
};
const base={path,bookResults:[],deep:true,depth:12,benchmark:1800,ratings:{white:900,black:2100},query,
  cancelled:()=>false,signal:new AbortController().signal,publish:()=>{},progress:()=>{}};
const results=await runGameReview(base);
assert.equal(results.length,10); assert(neuralCalls.length>32 && neuralCalls.length<=1200);
assert(results.filter(r=>r.maiaStatus==='complete').length>=8,'deep review should cover most non-obvious moves');
assert(results.some(r=>r.profileProbabilities?.length===7),'detailed profiles use seven levels');
assert(neuralCalls.every(c=>c.eloSelf>=1100&&c.eloSelf<=3000&&c.eloOppo>=1100&&c.eloOppo<=3000));
assert(neuralCalls.every(c=>c.eloOppo===(new Chess(c.fen).turn()==='w'?2100:1100)),'opponent rating stays fixed across the mover rating grid');
assert(results.filter(r=>r.mover==='white').every(r=>r.maiaAnchorElo===900));
assert.equal(buildReport(results,{}).players[0].profile.rating,null);
assert(queries.every(q=>q.positionCommand.includes('position fen')));
const beforeBook=queries.length, beforeBookMaia=neuralCalls.length;
const bookRows=results.slice(0,2).map(row=>({...row,status:'book',category:'book',bestScoreText:null,playedScoreText:null,lossPoints:null,maiaStatus:undefined}));
for (const deep of [false,true]) {
  const allBook=await runGameReview({...base,deep,path:path.slice(0,3),bookResults:bookRows});
  assert(allBook.every(row=>row.status==='book'&&row.playedScoreText===null&&row.lossPoints===null));
  assert.equal(queries.length,beforeBook,'both review modes skip Stockfish on an all-book line');
  assert.equal(neuralCalls.length,beforeBookMaia,'both review modes skip Maia on an all-book line');
}
const mixedQueries=[];
const mixed=await runGameReview({...base,depth:13,path:path.slice(0,4),bookResults:bookRows,
  query:input=>{mixedQueries.push(input);return query(input)}});
assert.deepEqual(mixed.map(row=>row.status),['book','book','complete']);
assert(mixedQueries.length>0&&mixedQueries.every(input=>input.positionCommand.includes('moves e2e4 e7e5')),
  'an evaluation after the book prefix still includes its history');
const before=queries.length;
await runGameReview({...base,cancelled:()=>true}); assert.equal(queries.length,before,'cancelled reviews must stop');

const score=(scoreText,evalCp,hasScore=true)=>({scoreText,evalCp,hasScore,pv:'e2e4 e7e5'});
assert.equal(judgeExerciseAttempt(score('+0.42',42),score('+0.40',40)).verdict,'accepted');
assert.equal(judgeExerciseAttempt(score('+0.42',42),score('-2.50',-250)).verdict,'retry');
assert.equal(judgeExerciseAttempt(score('+M2',100000),score('-M3',-100000)).verdict,'retry');
assert.equal(judgeExerciseAttempt(score('+0.42',42),score('?',0,false)).verdict,'unavailable');

const opportunityRows=[{...results[0],nodeId:'gift',mover:'white',lossPoints:20,status:'complete'},
  {...results[1],nodeId:'reply',mover:'black',lossPoints:12,status:'complete'}];
const opportunityReport=buildReport(opportunityRows,{});
assert.equal(opportunityReport.players[1].opportunities.available,1);
assert.equal(opportunityReport.players[1].opportunities.missed,1);
assert.equal(opportunityReport.players[0].opportunities.escaped,1);
assert.equal(opportunityReport.players[0].averageLoss,20,'linked opportunities do not double-count impact');
assert.equal(opportunityReport.players[0].qualityScore,opportunityReport.phases[0].decisionQuality,'player and phase quality use the same index');
assert.equal(opportunityRows[1].opportunitySourceNodeId,undefined,'building a report must not mutate saved rows');
const staleReply={...opportunityRows[1],opportunitySourceNodeId:'missing',opportunityAvailable:20,opportunityTaken:true};
assert.equal(buildReport([staleReply],{}).players[1].opportunities.available,0,'a missing neighboring move invalidates saved opportunity links');
assert.equal(buildReport([opportunityRows[0],{...opportunityRows[1],lossPoints:0}],{}).players[1].opportunities.taken,1);
const quickBefore=neuralCalls.length;
await runGameReview({...base,deep:false});
assert(neuralCalls.length-quickBefore<=6,'quick mode retains its small neural budget');
const stoppedBefore=queries.length;
const cancelAt=neuralCalls.length+1;
await runGameReview({...base,cancelled:()=>neuralCalls.length>=cancelAt});
assert.equal(neuralCalls.length,cancelAt,'cancellation stops the rating grid immediately');
assert(queries.length>=stoppedBefore);
let failures=0;
globalThis.analysisTestMaia=async()=>{failures++;throw new Error('test model unavailable')};
const failed=await runGameReview(base);
assert.equal(failures,2,'repeated model failures stop further neural requests');
assert(failed.filter(r=>r.maiaEligible).every(r=>r.maiaStatus==='unavailable'));

// A rare engine move earns a difficult-find tag only after a tempting alternative is verified as bad.
const testRoot=new Chess(new Chess().fen().replace('0 1','7 20'));
const testFen=testRoot.fen(); testRoot.move('e4');
const testPath=[{id:'proof-root',fen:testFen,moveUci:null,moveSan:null},{id:'proof-e4',fen:testRoot.fen(),moveUci:'e2e4',moveSan:'e4'}];
let neuralPhase=false, alternativesPrepared=false, checkedTemptation=false;
globalThis.analysisTestMaia=async input=>{
  assert(neuralPhase && !alternativesPrepared,'neural and Stockfish enrichment must use separate worker phases');
  const legal=new Chess(input.fen).moves({verbose:true}).map(m=>`${m.from}${m.to}${m.promotion??''}`);
  const good=legal.includes('e2e4')?'e2e4':legal[0],tempting=legal.includes('a2a3')?'a2a3':legal[1];
  const p=(input.eloSelf-1000)/20000;
  return {moves:legal.map(uci=>({uci,probability:uci===good?p:uci===tempting?.88:(.12-p)/(legal.length-2)})),playedMove:null,winProbability:.5};
};
const proof=await runGameReview({...base,path:testPath,ratings:{white:1800,black:1800},
 releaseStockfish:async()=>{neuralPhase=true},prepareAlternatives:async()=>{alternativesPrepared=true},
 query:async input=>{
   assert(!neuralPhase || alternativesPrepared,'SF alternative queries require releasing Maia first');
   const alternative=input.positionCommand.endsWith(' moves a2a3');
   if(alternative) checkedTemptation=true;
   const cp=alternative?-200:0,wdl=alternative?[100,200,700]:[400,200,400];
   return {scoreText:alternative?'-2.00':'+0.00',evalCp:cp,wdl,bestMove:input.fen===testFen?'e2e4':'a7a6',pv:input.fen===testFen?'e2e4 e7e5':'a7a6',
     depth:14,nodes:100,hasScore:true,candidates:input.fen===testFen?[{uci:'e2e4',evalCp:0,scoreText:'+0.00',wdl:[400,200,400],depth:14}]:[]};
 }});
assert(checkedTemptation); assert(proof[0].greatFind,'verified narrow good mass supports a difficult find');
assert(proof[0].goodMassUpper<=.15); assert.equal(proof[0].humanAlternatives.find(m=>m.uci==='a2a3').lossPoints,30);
assert.equal(proof[0].profileProbabilities.length,7);
console.log('PASS: seven-level coverage; rare/style signals; quality gates; opportunity links; bounded quick review; cancellation; missing model; verified difficult-find alternatives; WDL.');

const { indexTrainingRepertoires, trainingPositionKey, recordPositionReview, planDailyTraining, chooseTrainingReply } =
  await import(moduleUrl('src/training/schedule.ts'));
const { emptyOpeningFeed, intakeOpeningGames, finishOpeningAssessment, openingTrainingEvidence, openingDailyCandidates,
  openingRepertoireSignature, nextOpeningAssessment, verifyOpeningMove, trainingRecurrence } =
  await import(moduleUrl('src/training/openingFeed.ts'));
{
  const now = new Date(2026, 10, 11, 12).getTime();
  const day = 86_400_000;
  const fen = new Chess().fen();
  const prompt = { fen, side: 'white', kind: 'repertoire', answers: ['e2e4'], key: trainingPositionKey(fen) };
  assert.equal(trainingPositionKey('start'), prompt.key);
  assert.equal(trainingPositionKey(fen.replace('0 1', '4 12')), prompt.key);
  const first = recordPositionReview(undefined, 'first', now);
  const sameDay = recordPositionReview(first, 'first', now + 60_000);
  assert.equal(sameDay.stage, 1);
  assert.equal(sameDay.dueAt, first.dueAt);
  assert(sameDay.reviewedAt > first.reviewedAt);
  assert.equal(planDailyTraining([{ prompt }, { prompt }], {}, now).length, 1);
  assert.equal(planDailyTraining([{ prompt }], structuredClone({ [prompt.key]: first }), now).length, 0);
  assert.equal(planDailyTraining([{ prompt }], structuredClone({ [prompt.key]: first }), now + day).length, 1);
  assert.equal(recordPositionReview(first, 'first', now + day).stage, 2);
  const corrected = recordPositionReview(recordPositionReview(first, 'missed', now), 'corrected', now + 10);
  assert.equal(corrected.stage, 0);
  assert.equal(corrected.outcome, 'corrected');
  assert.equal(corrected.dueAt, now + 10 + day);
  const laterMistake = { prompt, lastMistakeAt: now + 30_000, mistakeGames: 2 };
  assert.equal(planDailyTraining([laterMistake], { [prompt.key]: first }, now + 60_000).length, 1);
  assert.equal(planDailyTraining([laterMistake], { [prompt.key]: sameDay }, now + 60_000).length, 0);
  assert.equal(chooseTrainingReply(['common', 'rare'], move => ({ encounters: move === 'common' ? 10_000 : 0, trouble: 0 }), () => .99), 'rare');

  const tree = (firstSan, replySan, inactive = false) => {
    const board = new Chess();
    const firstMove = board.move(firstSan);
    const replyMove = board.move(replySan);
    return { rootId: 'root', nextId: 3, nodes: {
      root: { id: 'root', parentId: null, fen: 'start', children: ['one'], moveUci: null, moveSan: null },
      one: { id: 'one', parentId: 'root', fen: firstMove.after, children: ['two'],
        moveUci: firstMove.lan, moveSan: firstMove.san, ...(inactive ? { inactiveStatus: 'historical' } : {}) },
      two: { id: 'two', parentId: 'one', fen: replyMove.after, children: [],
        moveUci: replyMove.lan, moveSan: replyMove.san },
    } };
  };
  const e4 = { id: 'e4', tree: tree('e4', 'e5') };
  const d4 = { id: 'd4', tree: tree('d4', 'd5') };
  const disabled = indexTrainingRepertoires({ white: [d4], black: [] }, false);
  const active = indexTrainingRepertoires({ white: [e4, d4, { id: 'inactive', tree: tree('f4', 'e5', true) }], black: [] }, false);
  assert.equal(active.white.get(prompt.key).moves.has('f2f4'), false);
  assert.notEqual(openingRepertoireSignature(active), openingRepertoireSignature(disabled));
  const game = { id: 'lichess:game0001', source: 'lichess', account: 'person', color: 'white', moves: 'e4 e5 Qh5 Nc6 Bc4 Nf6',
    createdAt: now - 100_000, rated: true, speed: 'blitz' };
  const newer = { ...game, id: 'chesscom:two', source: 'chesscom', createdAt: now + 20_000,
    url: 'https://www.chess.com/game/live/2' };
  const sound = { ...game, id: 'lichess:game0003', moves: 'Nf3 d5' };
  const missing = { ...game, id: 'chesscom:four', source: 'chesscom', moves: 'e4 c5 Nf3' };
  const games = [newer, game, sound, missing];
  const feed = intakeOpeningGames(emptyOpeningFeed, games, active);
  assert.equal(intakeOpeningGames(structuredClone(feed), games, active).seenGames.length, 4);
  const next = nextOpeningAssessment(feed, active, now);
  assert.equal(next[1].uci, 'd1h5', 'prioritize unprepared moves at active positions and rank them by recency');
  const [mistakeId, mistake] = Object.entries(feed.pending).find(([, item]) => item.uci === 'd1h5');
  assert.equal(mistake.count, 2);
  assert.deepEqual(mistake.games.map(entry => entry.id), [newer.id, game.id]);
  assert.deepEqual(mistake.history, ['e2e4', 'e7e5']);
  const result = await verifyOpeningMove(mistake, async input => {
    assert.equal(input.positionCommand, 'position startpos moves e2e4 e7e5');
    const bestMove = input.searchMoves?.[0] ?? 'g1f3';
    return { hasScore: true, bestMove, pv: bestMove, depth: 14, evalCp: input.searchMoves ? -180 : 45,
      scoreText: input.searchMoves ? '-1.80' : '+0.45' };
  }, new AbortController().signal);
  assert.equal(result.kind, 'mistake');
  const checked = finishOpeningAssessment(feed, mistakeId, result, now);
  assert.equal(checked.pending[mistakeId], undefined);
  assert.equal(openingTrainingEvidence(checked, disabled, now).mistakes.size, 0);
  const evidence = openingTrainingEvidence(checked, active, now);
  assert(evidence.missing.some(move => move.uci === 'c7c5'));
  const planned = openingDailyCandidates(active, evidence, 'white', 'e4', () => 0);
  const tactic = planned.find(item => item.prompt.kind === 'mistake').prompt;
  assert.deepEqual(tactic.answers, ['g1f3']);
  assert.equal(tactic.game.url, newer.url);
  assert.deepEqual(trainingRecurrence(evidence, { [tactic.key]: first }, new Set([tactic.key])),
    { opportunities: 1, mistakes: 1 });
  const retrying = finishOpeningAssessment(feed, mistakeId, null, now);
  assert.equal(retrying.pending[mistakeId].failures, 1);
  assert(retrying.pending[mistakeId].retryAt > now);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(() => verifyOpeningMove(mistake, async () => assert.fail('aborted job queried Stockfish'), controller.signal),
    { name: 'AbortError' });
}
console.log('Training queue, scheduling and recurrence checks passed.');
