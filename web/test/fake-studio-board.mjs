// Stands in for `python -m agent_runtime.studio_board` in offline route tests.
// Records each call in the working directory and answers by session id.
import {appendFileSync} from 'node:fs';

let input = '';
process.stdin.setEncoding('utf8').on('data', (chunk) => { input += chunk; }).on('end', () => {
  const request = JSON.parse(input);
  appendFileSync('calls.jsonl', JSON.stringify({argv: process.argv.slice(2), cwd: process.cwd(), env: process.env, request}) + '\n');
  const counts = {sceneCount: 2, shotCount: 5, dependencyCount: 3, duration: 42.5, changedShots: 0};
  if (request.sessionId === 'fails') {
    console.log('noise before the answer');
    console.log(JSON.stringify({error: 'The saved production changed while building.'}));
    process.exit(3);
  }
  if (request.sessionId === 'garbled') { console.log('{"state":"ready"}'); return; }
  if (request.sessionId === 'stale') { console.log(JSON.stringify({state: 'stale', ...counts, changedShots: 2})); return; }
  console.log('progress line');
  console.log(JSON.stringify({state: request.operation === 'build' ? 'ready' : 'missing', ...counts}));
});
