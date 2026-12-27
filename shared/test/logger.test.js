const test = require('node:test');
const assert = require('node:assert/strict');
const { PassThrough } = require('node:stream');
const { createLogger } = require('..');

function capture() {
  const stream = new PassThrough();
  let output = '';
  stream.on('data', (chunk) => { output += chunk; });
  return { stream, lines: () => output.trim().split('\n').map((line) => JSON.parse(line)) };
}

test('writes one JSON object per line with the service name and metadata', () => {
  const sink = capture();
  createLogger('svc', { stream: sink.stream }).info('hello', { requestId: 'r1' });
  const [line] = sink.lines();
  assert.equal(line.service, 'svc');
  assert.equal(line.message, 'hello');
  assert.equal(line.requestId, 'r1');
  assert.ok(line.timestamp);
});

test('removes credentials from connection strings anywhere in an entry', () => {
  const sink = capture();
  createLogger('svc', { stream: sink.stream }).error('cannot reach amqp://bob:hunter2@mq:5672', {
    detail: { uri: 'mongodb+srv://bob:p%40ss@cluster/db' },
    error: new Error('auth failed for mongodb://root:hunter2@db:27017'),
  });
  const text = JSON.stringify(sink.lines());
  assert.doesNotMatch(text, /hunter2|p%40ss/);
  assert.match(text, /amqp:\/\/\*\*\*@mq:5672/);
  assert.match(text, /auth failed/);
});

test('redacts values stored under secret-looking keys', () => {
  const sink = capture();
  createLogger('svc', { stream: sink.stream }).info('start', {
    MONGO_URI: 'hunter2', password: 'hunter2', nested: { accessToken: 'hunter2', Authorization: 'hunter2' },
    jwtSecret: 'hunter2', durationMs: 5,
  });
  const [line] = sink.lines();
  assert.doesNotMatch(JSON.stringify(line), /hunter2/);
  assert.equal(line.durationMs, 5);
});

test('keeps the message and stack of a logged error', () => {
  const sink = capture();
  createLogger('svc', { stream: sink.stream }).error('failed', { error: new Error('boom') });
  const [line] = sink.lines();
  assert.equal(line.error.message, 'boom');
  assert.match(line.error.stack, /logger\.test\.js/);
});
