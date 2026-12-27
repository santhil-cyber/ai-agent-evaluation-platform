// Runs inside a sealed copy of the chatbot. Speaks one JSON object per line.
// Model calls are handed to the Python runner, which holds the key and the budget.
const lines = require('readline').createInterface({ input: process.stdin });
const waiting = [];
const queue = [];
lines.on('line', (line) => (waiting.length ? waiting.shift()(line) : queue.push(line)));
lines.on('close', () => process.exit(0));
const read = async () => JSON.parse(queue.length ? queue.shift() : await new Promise((ok) => waiting.push(ok)));
const send = (value) => process.stdout.write(JSON.stringify(value) + '\n');

global.modelCall = async (url, body, options) => {
  if (url !== 'https://openrouter.ai/api/v1/chat/completions') throw new Error('Blocked host');
  send({ model: body, timeout: (options?.timeout || 18000) / 1000 });
  const answer = await read();
  if (answer.error) throw Object.assign(new Error('Model call failed'), { response: { status: answer.error } });
  return { data: answer.data };
};
console.log = console.error = console.warn = () => {};

const chat = require('./api/chat.js');
(async () => {
  for (;;) {
    const body = await read();
    const req = { method: 'POST', headers: {}, socket: { remoteAddress: 'relay' }, body };
    let status = 200;
    const res = {
      setHeader() {},
      status(code) { status = code; return this; },
      json(value) { send({ status, reply: value }); return this; },
      end() { send({ status, reply: {} }); return this; },
    };
    await chat(req, res);
  }
})().catch((error) => { send({ status: 500, reply: { error: String(error.message) } }); process.exit(1); });
