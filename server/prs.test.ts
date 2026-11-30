import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkOf, ghProblem, parsePr, rollup } from './prs.js';

test('checkOf reads check runs and commit statuses', () => {
  assert.deepEqual(checkOf({ __typename: 'CheckRun', name: 'test', workflowName: 'CI', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'u' }), { name: 'test', workflow: 'CI', state: 'fail', url: 'u' });
  assert.equal(checkOf({ __typename: 'CheckRun', name: 'b', status: 'IN_PROGRESS', conclusion: '' }).state, 'pending');
  assert.equal(checkOf({ __typename: 'CheckRun', name: 'c', status: 'COMPLETED', conclusion: 'SKIPPED' }).state, 'skipped');
  assert.deepEqual(checkOf({ __typename: 'StatusContext', context: 'ci/jenkins', state: 'SUCCESS', targetUrl: 't' }), { name: 'ci/jenkins', state: 'pass', url: 't' });
  assert.equal(checkOf({ __typename: 'StatusContext', context: 'x', state: 'ERROR' }).state, 'fail');
});

test('rollup: a failure wins, then anything running, else pass', () => {
  const c = (state: any) => ({ name: 'x', state, url: null });
  assert.equal(rollup([]), 'none');
  assert.equal(rollup([c('pass'), c('pending'), c('fail')]), 'fail');
  assert.equal(rollup([c('pass'), c('pending')]), 'pending');
  assert.equal(rollup([c('pass'), c('skipped')]), 'pass');
});

test('parsePr', () => {
  const pr = parsePr(JSON.stringify({ number: 12, url: 'https://github.com/o/r/pull/12', title: 'T', state: 'OPEN', isDraft: false, reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN',
    headRefName: 'fleet/x', baseRefName: 'development', autoMergeRequest: null, statusCheckRollup: [{ __typename: 'CheckRun', name: 'a', status: 'COMPLETED', conclusion: 'SUCCESS' }] }));
  assert.equal(pr.number, 12); assert.equal(pr.ci, 'pass'); assert.equal(pr.autoMerge, false); assert.equal(pr.reviewDecision, 'APPROVED');
});

test('ghProblem tells no PR apart from gh trouble', () => {
  assert.equal(ghProblem('no pull requests found for branch "fleet/x"'), null);
  assert.match(ghProblem('To get started with GitHub CLI, please run:  gh auth login')!, /not signed in/);
  assert.match(ghProblem('none of the git remotes configured for this repository point to a known GitHub host')!, /no GitHub remote/);
});
