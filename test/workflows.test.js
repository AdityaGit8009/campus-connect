import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import session from 'express-session';
import bcrypt from 'bcryptjs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import {
  User,
  Event,
  Notice,
  Complaint,
  Assignment,
  initIndexes,
} from '../src/models.js';
let mongo, app, uploadDir, student, other, faculty, admin, studentId, facultyId;
const password = 'Test-Passphrase-2026!';
const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF');
async function login(email, targetApp = app) {
  const agent = request.agent(targetApp);
  const session = await agent.get('/api/session');
  const auth = await agent
    .post('/api/auth/login')
    .set('x-csrf-token', session.body.csrf)
    .send({ email, password });
  assert.equal(auth.status, 200);
  return { agent, csrf: auth.body.csrf, id: auth.body.user.id };
}
const post = (client, url, body) =>
  client.agent.post(url).set('x-csrf-token', client.csrf).send(body);
before(async () => {
  mongo = await MongoMemoryServer.create({
    instance: { launchTimeout: 60000 },
  });
  await mongoose.connect(mongo.getUri());
  await initIndexes();
  uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'campus-test-'));
  app = createApp({
    secret: 'test-only-secret-with-more-than-32-characters',
    sessionStore: new session.MemoryStore(),
    uploadDir,
    logging: false,
  });
  for (const [email, role] of [
    ['student@test.edu', 'student'],
    ['other@test.edu', 'student'],
    ['faculty@test.edu', 'faculty'],
    ['admin@test.edu', 'admin'],
  ])
    await User.create({
      email,
      role,
      name: role + ' Person',
      password: await bcrypt.hash(password, 4),
    });
  student = await login('student@test.edu');
  studentId = student.id;
  other = await login('other@test.edu');
  faculty = await login('faculty@test.edu');
  facultyId = faculty.id;
  admin = await login('admin@test.edu');
});
after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
  if (uploadDir) await fs.rm(uploadDir, { recursive: true, force: true });
});
test('authentication, session renewal, hashing and duplicate prevention', async () => {
  const a = request.agent(app);
  const old = await a.get('/api/session');
  assert.equal((await a.post('/api/auth/register').send({})).status, 403);
  const r = await a
    .post('/api/auth/register')
    .set('x-csrf-token', old.body.csrf)
    .send({
      name: 'New Student',
      email: 'new@test.edu',
      password,
      role: 'admin',
    });
  assert.equal(r.status, 201);
  assert.equal(r.body.user.role, 'student');
  assert.notEqual(r.body.csrf, old.body.csrf);
  const saved = await User.findOne({ email: 'new@test.edu' }).select(
    '+password',
  );
  assert.notEqual(saved.password, password);
  assert(await bcrypt.compare(password, saved.password));
  const another = request.agent(app);
  const s = await another.get('/api/session');
  assert.equal(
    (
      await another
        .post('/api/auth/register')
        .set('x-csrf-token', s.body.csrf)
        .send({ name: 'Duplicate', email: 'new@test.edu', password })
    ).status,
    409,
  );
  assert.equal(
    (await a.post('/api/auth/logout').set('x-csrf-token', r.body.csrf)).status,
    200,
  );
  assert.equal((await a.get('/api/dashboard')).status, 401);
});
test('roles, CSRF, backend validation and stable pagination', async () => {
  assert.equal((await request(app).get('/api/notices')).status, 401);
  assert.equal(
    (
      await post(student, '/api/notices', {
        title: 'Attempt',
        body: 'Student cannot post notices.',
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await faculty.agent
        .post('/api/notices')
        .send({ title: 'Bad', body: 'Missing token' })
    ).status,
    403,
  );
  assert.equal(
    (await post(faculty, '/api/notices', { title: 'x', body: 'too short' }))
      .status,
    400,
  );
  for (let i = 0; i < 10; i++)
    assert.equal(
      (
        await post(faculty, '/api/notices', {
          title: 'Notice ' + i,
          body: 'A valid campus notice body.',
        })
      ).status,
      201,
    );
  const first = await student.agent.get('/api/notices?page=1&limit=4'),
    second = await student.agent.get('/api/notices?page=2&limit=4');
  assert.equal(first.body.total, 10);
  assert.equal(first.body.items.length, 4);
  assert(
    !first.body.items.some((a) =>
      second.body.items.some((b) => a._id === b._id),
    ),
  );
  assert.equal((await student.agent.get('/api/notices?page=0')).status, 400);
  const n = await Notice.create({
    title: 'Admin notice',
    body: 'Owned by another person.',
    author: admin.id,
  });
  assert.equal(
    (
      await faculty.agent
        .delete('/api/notices/' + n.id)
        .set('x-csrf-token', faculty.csrf)
    ).status,
    403,
  );
});
test('event capacity and duplicate registrations are enforced concurrently', async () => {
  const event = await Event.create({
    title: 'Small event',
    description: 'A capacity limited event.',
    location: 'Lab',
    date: new Date(Date.now() + 86400000),
    capacity: 1,
    author: facultyId,
  });
  const results = await Promise.all([
    post(student, '/api/events/' + event.id + '/register', {}),
    post(other, '/api/events/' + event.id + '/register', {}),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  const winner = results[0].status === 201 ? student : other;
  assert.equal(
    (await post(winner, '/api/events/' + event.id + '/register', {})).status,
    409,
  );
  assert.equal((await Event.findById(event.id)).registered, 1);
});
test('complaint privacy and administrator-only status update', async () => {
  const r = await post(student, '/api/complaints', {
    title: 'Network issue',
    description: 'The hostel network is unavailable.',
    category: 'IT',
  });
  assert.equal(r.status, 201);
  assert.equal((await other.agent.get('/api/complaints')).body.total, 0);
  assert.equal(
    (
      await student.agent
        .patch('/api/complaints/' + r.body._id)
        .set('x-csrf-token', student.csrf)
        .send({ status: 'Resolved' })
    ).status,
    403,
  );
  assert.equal(
    (
      await admin.agent
        .patch('/api/complaints/' + r.body._id)
        .set('x-csrf-token', admin.csrf)
        .send({ status: 'Resolved' })
    ).status,
    200,
  );
  assert.equal((await Complaint.findById(r.body._id)).status, 'Resolved');
});
test('private uploads reject spoofed PDFs and oversized files', async () => {
  assert.equal(
    (
      await student.agent
        .post('/api/me/resume')
        .set('x-csrf-token', student.csrf)
        .attach('file', Buffer.from('not a pdf'), {
          filename: 'resume.pdf',
          contentType: 'application/pdf',
        })
    ).status,
    400,
  );
  assert.equal(
    (
      await student.agent
        .post('/api/me/resume')
        .set('x-csrf-token', student.csrf)
        .attach('file', Buffer.alloc(5 * 1024 * 1024 + 1), {
          filename: 'big.pdf',
          contentType: 'application/pdf',
        })
    ).status,
    400,
  );
  assert.equal(
    (
      await student.agent
        .post('/api/me/resume')
        .set('x-csrf-token', student.csrf)
        .attach('file', pdf, {
          filename: 'resume.pdf',
          contentType: 'application/pdf',
        })
    ).status,
    200,
  );
  assert.equal((await student.agent.get('/api/me/resume')).status, 200);
  assert.equal((await other.agent.get('/api/me/resume')).status, 404);
  assert.equal((await request(app).get('/uploads')).status, 404);
});
test('assignment submission ownership, deadline, uniqueness and download permissions', async () => {
  const a = await Assignment.create({
    title: 'Web project',
    description: 'Submit a complete report.',
    due: new Date(Date.now() + 86400000),
    author: facultyId,
  });
  const send = () =>
    student.agent
      .post('/api/assignments/' + a.id + '/submit')
      .set('x-csrf-token', student.csrf)
      .attach('file', pdf, {
        filename: 'report.pdf',
        contentType: 'application/pdf',
      });
  const r = await send();
  assert.equal(r.status, 201);
  assert.equal((await send()).status, 409);
  assert.equal(
    (await student.agent.get('/api/submissions/' + r.body.id + '/file')).status,
    200,
  );
  assert.equal(
    (await faculty.agent.get('/api/submissions/' + r.body.id + '/file')).status,
    200,
  );
  assert.equal(
    (await other.agent.get('/api/submissions/' + r.body.id + '/file')).status,
    403,
  );
  a.due = new Date(Date.now() - 1000);
  await a.save();
  assert.equal(
    (
      await other.agent
        .post('/api/assignments/' + a.id + '/submit')
        .set('x-csrf-token', other.csrf)
        .attach('file', pdf, {
          filename: 'report.pdf',
          contentType: 'application/pdf',
        })
    ).status,
    409,
  );
});
test('admin account creation is protected and sensitive hashes are excluded', async () => {
  assert.equal((await student.agent.get('/api/users')).status, 403);
  const r = await post(admin, '/api/users', {
    name: 'New Faculty',
    email: 'new-faculty@test.edu',
    password,
    role: 'faculty',
  });
  assert.equal(r.status, 201);
  assert.equal(r.body.password, undefined);
  const list = await admin.agent.get('/api/users');
  assert(list.body.items.every((u) => !u.password));
});

test('MongoDB PDF storage survives a fresh app and restricts resume downloads', async () => {
  const options = {
    secret: 'test-only-secret-with-more-than-32-characters',
    sessionStore: new session.MemoryStore(),
    uploadDir,
    uploadStorage: 'mongodb',
    maxUploadBytes: 4 * 1024 * 1024,
    logging: false,
  };
  const writer = createApp(options);
  assert.equal((await request(writer).get('/api/session')).body.uploadLimitBytes, 4 * 1024 * 1024);
  const account = await login('other@test.edu', writer);
  const upload = (bytes) => account.agent
    .post('/api/me/resume')
    .set('x-csrf-token', account.csrf)
    .attach('file', bytes, { filename: 'test.pdf', contentType: 'application/pdf' });
  assert.equal((await upload(Buffer.alloc(4 * 1024 * 1024 + 1))).status, 400);
  assert.equal((await upload(pdf)).status, 200);
  const first = await User.findById(account.id).select('+resume');
  assert.match(first.resume, /^mongodb:/);

  const reader = createApp(options);
  const owner = await login('other@test.edu', reader);
  const download = await owner.agent.get('/api/me/resume');
  assert.equal(download.status, 200);
  assert.match(download.headers['content-type'], /^application\/pdf/);
  assert.equal(download.headers['cache-control'], 'private, no-store');
  assert.equal(Number(download.headers['content-length']), pdf.length);
  assert.equal((await request(reader).get('/api/me/resume')).status, 401);
  assert.equal((await upload(pdf)).status, 200);
  const oldFile = await mongoose.connection
    .collection('private_pdf_uploads').findOne({ _id: first.resume });
  assert.equal(oldFile, null);
});
