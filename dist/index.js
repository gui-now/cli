#!/usr/bin/env node
import { readFileSync } from 'fs';
import { execFile } from 'child_process';
// GUI_NOW_BASE_URL points the CLI at another GUI host (a preview, or a local
// fake API in the tests).
const BASE_URL = (process.env.GUI_NOW_BASE_URL || 'https://gui.now').replace(/\/+$/, '');
const API_URL = `${BASE_URL}/api/canvas`;
const isTTY = process.stdout.isTTY ?? false;
// Simple ANSI colors (only when TTY)
const green = (s) => (isTTY ? `\x1b[32m${s}\x1b[0m` : s);
const red = (s) => (isTTY ? `\x1b[31m${s}\x1b[0m` : s);
const dim = (s) => (isTTY ? `\x1b[2m${s}\x1b[0m` : s);
const bold = (s) => (isTTY ? `\x1b[1m${s}\x1b[0m` : s);
function printHelp() {
    console.log(`
${bold('gui')} — pipe HTML to gui.now, get a shareable URL

${bold('USAGE')}
  gui push [file] [options]    Create a canvas
  gui spaces                   List the spaces and folders your key can publish to
  gui open <id>                Open a canvas in the browser
  gui help                     Show this help

${bold('EXAMPLES')}
  cat index.html | gui push
  gui push index.html --title "My Dashboard"
  gui push --markdown README.md
  echo "<h1>Hello</h1>" | gui push --open
  gui push plan.html --space Stellar --folder Plans

${bold('OPTIONS')}
  -t, --title <title>     Canvas title
  -e, --expires <dur>     Expiry: 1h, 24h, 7d, 14d, 30d
  -m, --markdown          Treat input as markdown
  -o, --open              Open URL in browser after creation
      --space <name|id>   Space to publish into (connect-link or team key)
      --folder <name|id>  Folder in that space, or in your default space
  -j, --json              Output full JSON response
  -h, --help              Show help

${bold('ENVIRONMENT')}
  GUI_NOW_API_KEY          Your GUI key. A connect-link key (gui_agent_) can
                           pick a space and folder by name; a team key
                           (gui_team_) takes their ids. An account key
                           (gui_live_) always publishes to your default space.
`);
}
function parseArgs(argv) {
    const result = {
        command: '',
        file: undefined,
        title: undefined,
        expires: undefined,
        space: undefined,
        folder: undefined,
        markdown: false,
        json: false,
        open: false,
        help: false,
        id: undefined,
    };
    const args = argv.slice(2);
    let i = 0;
    // First positional = command
    if (args.length > 0 && !args[0].startsWith('-')) {
        result.command = args[0];
        i = 1;
    }
    while (i < args.length) {
        const arg = args[i];
        switch (arg) {
            case '-t':
            case '--title':
                result.title = args[++i];
                break;
            case '-e':
            case '--expires':
                result.expires = args[++i];
                break;
            case '--space':
                result.space = args[++i];
                break;
            case '--folder':
                result.folder = args[++i];
                break;
            case '-m':
            case '--markdown':
                result.markdown = true;
                break;
            case '-j':
            case '--json':
                result.json = true;
                break;
            case '-o':
            case '--open':
                result.open = true;
                break;
            case '-h':
            case '--help':
                result.help = true;
                break;
            default:
                // Positional: file or id
                if (!result.file && !arg.startsWith('-')) {
                    if (result.command === 'open') {
                        result.id = arg;
                    }
                    else {
                        result.file = arg;
                    }
                }
                break;
        }
        i++;
    }
    return result;
}
function readStdin() {
    return new Promise((resolve, reject) => {
        // An interactive terminal means nothing is being piped in.
        if (process.stdin.isTTY) {
            resolve('');
            return;
        }
        const chunks = [];
        let sawData = false;
        // stdin can be an open pipe with no writer, in which case 'end' never
        // fires and we wait forever. A timeout would fix the hang but would also
        // truncate a slow producer, which is worse -- `slow-command | gui push`
        // is legitimate and may take seconds to emit its first byte. So keep
        // waiting, but say so, and only on a terminal where it will not pollute
        // piped output.
        const hint = setTimeout(() => {
            if (!sawData && isTTY) {
                console.error(dim('Waiting for input on stdin... (Ctrl-C to cancel)'));
            }
        }, 2000);
        hint.unref();
        process.stdin.on('data', (chunk) => {
            sawData = true;
            clearTimeout(hint);
            chunks.push(chunk);
        });
        process.stdin.on('end', () => {
            clearTimeout(hint);
            resolve(Buffer.concat(chunks).toString('utf-8'));
        });
        process.stdin.on('error', (err) => {
            clearTimeout(hint);
            reject(err);
        });
    });
}
function openUrl(url) {
    // execFile, not exec: the URL can carry a canvas id straight from argv, and
    // interpolating that into a shell string lets `gui open '$(...)'` run it.
    if (process.platform === 'darwin') {
        execFile('open', [url]);
    }
    else if (process.platform === 'win32') {
        // `start` is a cmd.exe builtin, so it needs a shell to live in. The empty
        // string is the window title cmd would otherwise take the URL to be.
        execFile('cmd', ['/c', 'start', '', url]);
    }
    else {
        execFile('xdg-open', [url]);
    }
}
function apiKey() {
    // GUI_NEW_API_KEY is the pre-rename name; still honoured so existing Pro
    // keys keep working without the user having to re-export anything.
    return process.env.GUI_NOW_API_KEY || process.env.GUI_NEW_API_KEY || undefined;
}
const NEEDS_KEY = 'Set GUI_NOW_API_KEY to a connect-link key (gui_agent_) or a team key (gui_team_) to choose a space or folder.';
async function listSpaces(key) {
    const res = await fetch(`${BASE_URL}/api/spaces`, { headers: { 'x-api-key': key } });
    let data = {};
    try {
        data = (await res.json());
    }
    catch {
        // Not JSON: fall through to the status line.
    }
    if (!res.ok)
        throw new Error(data.error || `API error (${res.status})`);
    return { spaces: Array.isArray(data.spaces) ? data.spaces : [] };
}
// An id wins over a name; names match in any case. Two names that only differ
// in case are ambiguous, so the caller has to send the id.
function pick(items, value, what, where) {
    const byId = items.find((x) => x.id === value);
    if (byId)
        return byId;
    const named = items.filter((x) => x.name.toLowerCase() === value.toLowerCase());
    if (named.length === 1)
        return named[0];
    if (named.length > 1) {
        throw new Error(`More than one ${what} is named "${value}"${where}: ${named.map((x) => x.id).join(', ')}. Pass the id instead.`);
    }
    throw new Error(`No ${what} named "${value}"${where}. Run gui spaces to see what this key can use.`);
}
// Turns --space/--folder into the ids POST /api/canvas takes. Connect-link keys
// can list their spaces, so names work. Team keys can't list (GET /api/spaces
// is for connect-link keys), so their values go through as ids. Account keys
// always publish to the default space and the API ignores both fields, so say
// that instead of publishing somewhere the caller didn't ask for.
async function resolveTarget(space, folder) {
    if (!space && !folder)
        return {};
    const key = apiKey();
    if (!key)
        throw new Error(NEEDS_KEY);
    if (key.startsWith('gui_live_')) {
        throw new Error('Account keys (gui_live_) always publish to your default space, so --space and --folder would be ignored. Drop them, or use a connect-link key.');
    }
    if (key.startsWith('gui_team_')) {
        return { ...(space ? { space_id: space } : {}), ...(folder ? { group_id: folder } : {}) };
    }
    const { spaces } = await listSpaces(key);
    const target = space ? pick(spaces, space, 'space', '') : spaces.find((s) => s.default) || spaces[0];
    if (!target)
        throw new Error('This key has no space to publish to. Run gui spaces to check.');
    const group = folder ? pick(target.groups || [], folder, 'folder', ` in ${target.name}`) : undefined;
    return { ...(space ? { space_id: target.id } : {}), ...(group ? { group_id: group.id } : {}) };
}
async function createCanvas(content, opts) {
    const body = {};
    if (opts.markdown) {
        body.markdown = content;
    }
    else {
        body.html = content;
    }
    if (opts.title)
        body.title = opts.title;
    if (opts.expires)
        body.expires = opts.expires;
    if (opts.space_id)
        body.space_id = opts.space_id;
    if (opts.group_id)
        body.group_id = opts.group_id;
    const headers = { 'Content-Type': 'application/json' };
    const key = apiKey();
    if (key)
        headers['x-api-key'] = key;
    const res = await fetch(API_URL, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
    });
    if (res.status === 429) {
        const retryAfter = res.headers.get('Retry-After') || '3600';
        throw new Error(`Rate limited. Try again in ${retryAfter} seconds.`);
    }
    const data = (await res.json());
    if (!res.ok) {
        throw new Error(data.error || `API error (${res.status})`);
    }
    return data;
}
async function main() {
    const opts = parseArgs(process.argv);
    if (opts.help || (!opts.command && process.argv.length <= 2)) {
        printHelp();
        process.exit(0);
    }
    if (opts.command === 'help') {
        printHelp();
        process.exit(0);
    }
    if (opts.command === 'open') {
        if (!opts.id) {
            console.error(red('Error: gui open requires a canvas ID'));
            process.exit(1);
        }
        openUrl(`https://gui.now/${opts.id}`);
        console.log(dim(`Opening https://gui.now/${opts.id}`));
        process.exit(0);
    }
    if (opts.command === 'spaces') {
        const key = apiKey();
        if (!key) {
            console.error(red(`Error: ${NEEDS_KEY}`));
            process.exit(1);
        }
        try {
            const data = await listSpaces(key);
            if (opts.json) {
                console.log(JSON.stringify(data, null, 2));
            }
            else {
                for (const s of data.spaces) {
                    const tags = [s.default ? 'default' : '', s.kind === 'team' ? 'team' : ''].filter(Boolean);
                    console.log(`${bold(s.name)}  ${dim(s.id)}${tags.length ? `  (${tags.join(', ')})` : ''}`);
                    for (const g of s.groups || [])
                        console.log(`  ${g.name}  ${dim(g.id)}`);
                }
            }
        }
        catch (err) {
            console.error(red(`Error: ${err.message}`));
            process.exit(1);
        }
        process.exit(0);
    }
    if (opts.command === 'push') {
        // Check --space/--folder before reading input, so a wrong name costs nothing.
        let target = {};
        try {
            target = await resolveTarget(opts.space, opts.folder);
        }
        catch (err) {
            console.error(red(`Error: ${err.message}`));
            process.exit(1);
        }
        let content = '';
        if (opts.file) {
            try {
                content = readFileSync(opts.file, 'utf-8');
            }
            catch (err) {
                console.error(red(`Error: Cannot read file '${opts.file}'`));
                process.exit(1);
            }
        }
        else {
            try {
                content = await readStdin();
            }
            catch (err) {
                console.error(red(`Error: Cannot read stdin — ${err.message}`));
                process.exit(1);
            }
        }
        if (!content.trim()) {
            console.error(red('Error: No content provided. Pipe HTML or pass a file.'));
            console.error(dim('  cat index.html | gui push'));
            console.error(dim('  gui push index.html'));
            process.exit(1);
        }
        try {
            const data = await createCanvas(content, {
                title: opts.title,
                expires: opts.expires,
                markdown: opts.markdown,
                ...target,
            });
            if (opts.json) {
                console.log(JSON.stringify(data, null, 2));
            }
            else {
                console.log(green(data.url));
                if (isTTY) {
                    console.log(dim(`expires ${data.expires_at}`));
                }
            }
            if (opts.open) {
                openUrl(data.url);
            }
        }
        catch (err) {
            console.error(red(`Error: ${err.message}`));
            process.exit(1);
        }
    }
    else {
        console.error(red(`Unknown command: ${opts.command}`));
        console.error(dim('Run gui help for usage'));
        process.exit(1);
    }
}
main();
