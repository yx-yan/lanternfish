# Lanternfish for VS Code

Your Claude, Codex and Gemini usage limits in the status bar, so you can see them while you code.

```
$(pulse) C 84% · X 42% · G 100%
```

Hover for one card per service (bars, % left, reset countdown); the item turns yellow at 20% left and red at 5%, judged on the windows it shows.

It reads `~/Library/Application Support/Lanternfish/usage.json`, which the [Lanternfish](https://github.com/yx-yan/lanternfish) menu bar app rewrites after every refresh. The extension sends no requests and reads no tokens, so the usage endpoints are never asked twice. If the file is over 15 minutes old the text dims; set `lanternfish.command` to the `lanternfish` CLI path to fetch with `lanternfish --json` instead while the app is not running.

## Build and install

```bash
cd vscode
npm install
npm test
npm run package                                  # lanternfish.vsix
code --install-extension lanternfish.vsix
```

Then run *Developer: Reload Window*.
