# gui-now

CLI for [GUI](https://gui.now) — pipe HTML to get a shareable URL.

## Install

```bash
npm install -g gui-now
```

Or use directly:

```bash
npx gui-now push index.html
```

## Usage

```bash
# Pipe HTML from stdin
cat index.html | gui push

# Push a file
gui push index.html

# With a title
gui push index.html --title "My Dashboard"

# Push markdown
gui push --markdown README.md

# Open in browser after creation
gui push index.html --open

# Get full JSON response
gui push index.html --json

# Set expiry (Pro)
gui push index.html --expires 7d

# Open an existing canvas
gui open abc123

# Publish into a space and folder (connect-link key)
gui spaces
gui push plan.html --space Stellar --folder Plans
```

## Options

| Flag | Short | Description |
|------|-------|-------------|
| `--title` | `-t` | Canvas title |
| `--expires` | `-e` | Expiry: `1h`, `24h`, `7d`, `14d`, `30d` |
| `--markdown` | `-m` | Treat input as markdown |
| `--open` | `-o` | Open URL in browser after creation |
| `--json` | `-j` | Output full JSON response |
| `--space` | | Space to publish into, by name or id |
| `--folder` | | Folder to file the page in, by name or id |
| `--help` | `-h` | Show help |

## Choose a space and folder

A connect-link key (`gui_agent_`, from a connect link your person approved) publishes into its default space unless you name another. `gui spaces` lists the spaces the key can publish to, default first, each with its folders and their ids (`--json` for the raw response).

`gui push --space <name|id> --folder <name|id>` files the page there. Names match in any case. With `--folder` alone, the folder is looked up in your default space. A name that matches nothing, or matches two folders, stops before anything is published and tells you what to pass instead.

- Team keys (`gui_team_`) can't list spaces, so pass the space and folder ids.
- Account keys (`gui_live_`) always publish to your default space. The CLI refuses `--space` and `--folder` with them rather than publish somewhere you didn't ask for.

## Environment Variables

| Variable | Description |
|----------|-------------|
| `GUI_NOW_API_KEY` | Your GUI key: Pro or account key for higher rate limits (100/hr vs 5/hr) and longer expiry, or a connect-link or team key to choose a space and folder |
| `GUI_NOW_BASE_URL` | Another GUI host, such as a preview deploy. Defaults to `https://gui.now` |

## Requirements

Node.js 18+ (uses native `fetch`).

## License

MIT
