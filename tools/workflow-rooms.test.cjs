const assert = require('node:assert/strict');
const { makeRooms, policy } = require('../electron/workflowRooms.cjs');

async function main() {
  const users = Array.from({ length: 10 }, (_, i) => ({ id: String(i), name: 'User ' + i,
    state: 'active', permissions: policy({ fullscreen: false }) }));
  let ties = 0, machine = { connected: true, job: { active: false } };
  const rooms = makeRooms({ users: () => users, machine: () => machine,
    askTie: async () => { ties++; return true; }, requestCnc: async () => true,
    fail: (status, message) => { throw Object.assign(new Error(message), { status }); } });
  const observe = (user, room) => rooms.state(user, { view: room, fullscreen: true });
  for (const user of users) observe(user, 'ide');
  rooms.act(users[0], { room: 'ide', action: 'solo-request' });
  const ballot = observe(users[1], 'ide').ballot;
  assert.equal(ballot.count, 10);
  for (const user of users.slice(1, 5)) rooms.act(user, { room: 'ide', action: 'solo-vote', vote: ballot.id, yes: true });
  assert.equal(observe(users[9], 'ide').solo, undefined);
  rooms.act(users[5], { room: 'ide', action: 'solo-vote', vote: ballot.id, yes: true });
  assert.equal(observe(users[9], 'ide').solo.id, '0');
  assert.equal(rooms.writeAllowed(users[9], 'ide/Sketch.ino'), false);
  assert.equal(rooms.writeAllowed(users[0], 'ide/Sketch.ino'), true);
  rooms.act(rooms.owner, { room: 'ide', action: 'solo-end' });
  rooms.act(users[1], { room: 'ide', action: 'solo-request' });
  const tied = observe(users[0], 'ide').ballot;
  for (const user of users.filter(({ id }) => id !== '1')) {
    rooms.act(user, { room: 'ide', action: 'solo-vote', vote: tied.id, yes: Number(user.id) < 5 });
  }
  await Promise.resolve();
  assert.equal(ties, 1);
  assert.equal(observe(users[0], 'ide').solo.id, '1');
  users[1].state = 'paused';
  assert.equal(observe(users[0], 'ide').solo, undefined);

  users[2].permissions = policy({ blocked: ['pcb', 'cnc'] });
  assert.equal(rooms.writeAllowed(users[2], 'pcb/board.json'), false);
  assert.throws(() => rooms.act(users[2], { room: 'pcb', action: 'message', text: 'blocked' }), { status: 403 });
  assert.equal(observe(users[2], 'cnc').cnc, undefined);
  machine = { connected: true, job: { active: true, accepted: 500, executedLine: 470 } };
  assert.equal(rooms.writeAllowed(users[0], 'cnc/program.nc'), false);
  assert.equal(observe(users[0], 'cnc').cnc.job.executedLine, 470);
  assert.throws(() => rooms.act(users[0], { room: 'cnc', action: 'cnc-request' }, { file: () => ({ value: 'G0' }) }), { status: 409 });
  const message = rooms.act(users[0], { room: 'ide', action: 'message', text: 'Please review',
    attachment: { name: 'notes.txt', b64: Buffer.from('Wiring notes').toString('base64') } });
  assert.equal(rooms.attachment(rooms.owner, message.attachment.id).data.toString(), 'Wiring notes');
  assert.equal(rooms.state(rooms.owner, { view: 'chat', includeChat: true }).chat[0].room, 'ide');
  const chat = (user, room) => rooms.state(user, { view: 'chat', chatRoom: room, fullscreen: true });
  chat(users[0], 'ide'); chat(users[3], 'planning');
  assert.equal(chat(users[0], 'ide').peers.length, 0);
  chat(users[3], 'ide');
  assert.deepEqual(chat(users[0], 'ide').peers.map(({ id }) => id), ['3']);
  rooms.act(users[3], { action: 'solo-request', room: 'chat', chatRoom: 'ide' });
  const chatBallot = chat(users[0], 'ide').ballot;
  assert.equal(chatBallot.count, 2);
  rooms.act(users[0], { action: 'solo-vote', room: 'chat', chatRoom: 'ide', vote: chatBallot.id, yes: true });
  assert.equal(chat(users[0], 'ide').solo.id, '3');
  assert.throws(() => rooms.act(users[0], { action: 'message', room: 'ide', text: 'blocked by solo' }), { status: 423 });
  assert.equal(rooms.writeAllowed(users[0], 'ide/main.py'), true);
  assert.equal(chat(users[0], 'planning').solo, undefined);
  console.log('Room majority and host tiebreak, permissions, CNC lock and chat attachment passed.');
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
