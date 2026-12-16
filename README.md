# YouTube Transcript Summary

Yes, this was vibecoded and you could do it too :)

A Chrome extension that summarizes the YouTube video you are watching. It reads the video's transcript from the page and sends it to your localClaude Code CLI through Chrome native messaging. The extension has no server of its own and needs no API key.

![Architecture](images/architecture.png)
![Screencap](images/screencap.png)



## Requirements

- macOS (the installer writes to Chrome's macOS native-messaging folder)
- Google Chrome 116 or later
- Node.js (developed on v26)
- Claude Code CLI on your `PATH`, signed in (run `claude` once and complete the login)

Each summary counts against your Claude plan.

## Install

1. Get the code and open its folder in a terminal.

2. Load the extension in Chrome:
   1. Open `chrome://extensions`.
   2. Turn on **Developer mode** (top right).
   3. Click **Load unpacked** and select the `extension/` folder.
   4. Copy the extension ID (32 letters) from its card.

3. Register the native host with that ID. Run this from the project folder, the one that contains `package.json`:

   ```bash
   npm run install-host -- <extension-id>
   ```

   This finds `claude` and `node`, writes `native-host/run-host.sh`, and registers `com.proatwork.transcript_summary` with Chrome. If `claude` is not on your `PATH`, set its absolute path:

   ```bash
   CLAUDE_BIN=/absolute/path/to/claude npm run install-host -- <extension-id>
   ```

4. Reload the extension on `chrome://extensions`.

## Use

1. Open a YouTube video (`https://www.youtube.com/watch?v=…`).
2. Click the extension's toolbar icon. The side panel opens.
3. Click **Summarize**. The summary streams in, with timestamps you can look up in the video.

The panel only works on watch pages, and only for videos that have a transcript.

## Troubleshooting

| Symptom | Fix |
|---|---|
| "The native host is not installed or stopped unexpectedly" | Run `npm run install-host -- <extension-id>` again with the ID shown on `chrome://extensions`. The panel shows the exact command. |
| "The claude CLI was not found" | Install Claude Code, or rerun the installer with `CLAUDE_BIN` set. |
| "Not logged in" | Run `claude` in a terminal and sign in. |
| It stopped working after you moved the folder, reinstalled the extension or changed Node version | The launcher stores absolute paths and the extension ID. Rerun `npm run install-host -- <extension-id>`. |
| "Reload the page and try again" | Reload the YouTube tab. YouTube may also have changed its internal transcript endpoint. |

## Uninstall

```bash
npm run uninstall-host
```

Then remove the extension on `chrome://extensions`.

## Development

```bash
npm test
```

Runs the test suite with Node's built-in test runner. The project has no npm dependencies.
