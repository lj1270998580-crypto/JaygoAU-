import test from 'node:test';
import assert from 'node:assert/strict';
import { diagnoseVoiceQuery, makeSpeakerId, getVoiceBody } from '../electron/volcVoice';

test('a clone display name is independent of its valid unique provider ID', () => {
  const first = makeSpeakerId();
  assert.match(first, /^custom_[A-Za-z0-9_-]{1,248}[A-Za-z0-9]$/);
  assert.notEqual(makeSpeakerId(), first);
  assert.deepEqual(getVoiceBody(first), { speaker_id: 'custom_speaker_id', custom_speaker_id: first });
  assert.deepEqual(getVoiceBody('jaygo_older_123abc'), {
    speaker_id: 'custom_speaker_id',
    custom_speaker_id: 'jaygo_older_123abc',
  });
  assert.deepEqual(getVoiceBody('S_older_voice'), { speaker_id: 'S_older_voice' });
});

test('a resource mismatch and a generic server error cannot confirm permissions', () => {
  const mismatch = diagnoseVoiceQuery(500, { message: 'resource ID is mismatched with speaker related resource' });
  assert.equal(mismatch.stage, 'resource-mismatch');
  assert.equal(mismatch.keyValid, null);
  assert.equal(mismatch.resourceGranted, null);
  const failure = diagnoseVoiceQuery(500, { message: 'internal error' });
  assert.equal(failure.stage, 'server-error');
  assert.equal(failure.keyValid, null);
  assert.equal(failure.resourceGranted, null);
});

test('a real voice query distinguishes success, missing voice, and invalid credentials', () => {
  assert.equal(diagnoseVoiceQuery(200, { status: 2 }).ok, true);
  assert.equal(diagnoseVoiceQuery(200, { status: 0 }).ok, false);
  assert.equal(diagnoseVoiceQuery(200, { status: 0 }).resourceGranted, null);
  assert.equal(diagnoseVoiceQuery(200, {}).ok, false);
  assert.equal(diagnoseVoiceQuery(401, {}).keyValid, false);
  assert.equal(diagnoseVoiceQuery(403, { code: 45000030, message: 'resource not granted' }).resourceGranted, false);
});
