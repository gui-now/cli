// Runs the built CLI (dist/index.js) against a local fake GUI API.
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const BIN = fileURLToPath(new URL('../dist/index.js', import.meta.url))

const SPACES = {
  spaces: [
    {
      id: 'sp_default',
      name: 'Stellar',
      kind: 'personal',
      team: null,
      default: true,
      groups: [
        { id: 'gr_plans', name: 'Plans', position: 0 },
        { id: 'gr_notes', name: 'Notes', position: 1 },
      ],
    },
    {
      id: 'sp_team',
      name: 'Acme',
      kind: 'team',
      team: { id: 'tm_1', name: 'Acme' },
      default: false,
      groups: [
        { id: 'gr_acme_plans', name: 'Plans', position: 0 },
        { id: 'gr_dup_a', name: 'Drafts', position: 1 },
        { id: 'gr_dup_b', name: 'drafts', position: 2 },
      ],
    },
  ],
}

const CREATED = { id: 'abc123', url: 'https://gui.now/abc123', edit_token: 'tok', expires_at: '2026-12-23T00:00:00Z', pro: false, format: 'html' }

let server
let base
let requests = []
let respond = () => ({ status: 200, body: {} })

before(async () => {
  server = createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => {
      requests.push({ method: req.method, url: req.url, headers: req.headers, body: raw ? JSON.parse(raw) : undefined })
      const { status, body, headers = {} } = respond(req)
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers })
      res.end(JSON.stringify(body))
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${server.address().port}`
})

after(() => server.close())

beforeEach(() => {
  requests = []
  respond = (req) => {
    if (req.method === 'GET' && req.url === '/api/spaces') return { status: 200, body: SPACES }
    if (req.method === 'POST' && req.url === '/api/canvas') return { status: 201, body: CREATED }
    return { status: 404, body: { error: 'not found' } }
  }
})

function run(args, { input, env = {} } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [BIN, ...args], {
      env: { PATH: process.env.PATH, GUI_NOW_BASE_URL: base, ...env },
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (c) => (stdout += c))
    child.stderr.on('data', (c) => (stderr += c))
    child.on('close', (code) => resolve({ code, stdout, stderr }))
    child.stdin.end(input ?? '')
  })
}

const AGENT = { GUI_NOW_API_KEY: 'gui_agent_test' }

test('push without --space or --folder sends neither and never lists spaces', async () => {
  const r = await run(['push'], { input: '<h1>hi</h1>', env: AGENT })
  assert.equal(r.code, 0, r.stderr)
  assert.equal(r.stdout.trim(), 'https://gui.now/abc123')
  assert.deepEqual(requests.map((q) => `${q.method} ${q.url}`), ['POST /api/canvas'])
  assert.equal(requests[0].body.space_id, undefined)
  assert.equal(requests[0].body.group_id, undefined)
})

test('gui spaces lists each space with its folders and ids', async () => {
  const r = await run(['spaces'], { env: AGENT })
  assert.equal(r.code, 0, r.stderr)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].method, 'GET')
  assert.equal(requests[0].url, '/api/spaces')
  assert.equal(requests[0].headers['x-api-key'], 'gui_agent_test')
  const lines = r.stdout.trimEnd().split('\n')
  assert.match(lines[0], /^Stellar\s+sp_default\s+\(default\)$/)
  assert.match(lines[1], /^ {2}Plans\s+gr_plans$/)
  assert.match(lines[2], /^ {2}Notes\s+gr_notes$/)
  assert.match(lines[3], /^Acme\s+sp_team\s+\(team\)$/)
})

test('gui spaces --json prints the API response', async () => {
  const r = await run(['spaces', '--json'], { env: AGENT })
  assert.equal(r.code, 0, r.stderr)
  assert.deepEqual(JSON.parse(r.stdout), SPACES)
})

test('gui spaces without a key says which key it needs and sends nothing', async () => {
  const r = await run(['spaces'])
  assert.equal(r.code, 1)
  assert.match(r.stderr, /GUI_NOW_API_KEY/)
  assert.equal(requests.length, 0)
})

test('gui spaces shows the API error on 401', async () => {
  respond = () => ({ status: 401, body: { error: 'Unknown or disconnected key' } })
  const r = await run(['spaces'], { env: AGENT })
  assert.equal(r.code, 1)
  assert.match(r.stderr, /Unknown or disconnected key/)
})

test('push --space and --folder resolve names (any case) to ids', async () => {
  const r = await run(['push', '--space', 'acme', '--folder', 'PLANS'], { input: '<h1>hi</h1>', env: AGENT })
  assert.equal(r.code, 0, r.stderr)
  assert.deepEqual(requests.map((q) => `${q.method} ${q.url}`), ['GET /api/spaces', 'POST /api/canvas'])
  assert.equal(requests[1].body.space_id, 'sp_team')
  assert.equal(requests[1].body.group_id, 'gr_acme_plans')
  assert.equal(requests[1].headers['x-api-key'], 'gui_agent_test')
})

test('push --space takes an id as well as a name', async () => {
  const r = await run(['push', '--space', 'sp_team'], { input: '<h1>hi</h1>', env: AGENT })
  assert.equal(r.code, 0, r.stderr)
  assert.equal(requests[1].body.space_id, 'sp_team')
  assert.equal(requests[1].body.group_id, undefined)
})

test('push --folder alone looks in the default space and sends only group_id', async () => {
  const r = await run(['push', '--folder', 'Plans'], { input: '<h1>hi</h1>', env: AGENT })
  assert.equal(r.code, 0, r.stderr)
  assert.equal(requests[1].body.space_id, undefined)
  assert.equal(requests[1].body.group_id, 'gr_plans')
})

test('an unknown space name stops before anything is published', async () => {
  const r = await run(['push', '--space', 'Nope'], { input: '<h1>hi</h1>', env: AGENT })
  assert.equal(r.code, 1)
  assert.match(r.stderr, /No space named "Nope"/)
  assert.match(r.stderr, /gui spaces/)
  assert.deepEqual(requests.map((q) => q.method), ['GET'])
})

test('an unknown folder names the space it looked in', async () => {
  const r = await run(['push', '--space', 'Acme', '--folder', 'Ideas'], { input: '<h1>hi</h1>', env: AGENT })
  assert.equal(r.code, 1)
  assert.match(r.stderr, /No folder named "Ideas" in Acme/)
  assert.deepEqual(requests.map((q) => q.method), ['GET'])
})

test('a folder name that matches two folders asks for the id', async () => {
  const r = await run(['push', '--space', 'Acme', '--folder', 'drafts'], { input: '<h1>hi</h1>', env: AGENT })
  assert.equal(r.code, 1)
  assert.match(r.stderr, /gr_dup_a/)
  assert.match(r.stderr, /gr_dup_b/)
  assert.deepEqual(requests.map((q) => q.method), ['GET'])
})

test('--space without a key stops before reading input or publishing', async () => {
  const r = await run(['push', '--space', 'Acme'], { input: '<h1>hi</h1>' })
  assert.equal(r.code, 1)
  assert.match(r.stderr, /GUI_NOW_API_KEY/)
  assert.equal(requests.length, 0)
})

test('an account key with --folder is refused, since the API would ignore it', async () => {
  const r = await run(['push', '--folder', 'Plans'], { input: '<h1>hi</h1>', env: { GUI_NOW_API_KEY: 'gui_live_test' } })
  assert.equal(r.code, 1)
  assert.match(r.stderr, /default space/)
  assert.equal(requests.length, 0)
})

test('a team key sends --space and --folder as ids without listing', async () => {
  const r = await run(['push', '--space', 'sp_team', '--folder', 'gr_acme_plans'], {
    input: '<h1>hi</h1>',
    env: { GUI_NOW_API_KEY: 'gui_team_test' },
  })
  assert.equal(r.code, 0, r.stderr)
  assert.deepEqual(requests.map((q) => `${q.method} ${q.url}`), ['POST /api/canvas'])
  assert.equal(requests[0].body.space_id, 'sp_team')
  assert.equal(requests[0].body.group_id, 'gr_acme_plans')
})

test('a 403 for a space the key cannot use is shown as the API says it', async () => {
  respond = (req) => {
    if (req.method === 'GET') return { status: 200, body: SPACES }
    return { status: 403, body: { error: 'This key cannot publish to that space.' } }
  }
  const r = await run(['push', '--space', 'Acme'], { input: '<h1>hi</h1>', env: AGENT })
  assert.equal(r.code, 1)
  assert.match(r.stderr, /cannot publish to that space/)
})
