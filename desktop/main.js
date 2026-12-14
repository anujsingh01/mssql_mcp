// Vaani desktop (Windows and Mac): a window onto Vaani's server. The server holds every key (the AI key and the
// voice key) and does the thinking, the speaking and the hearing; this computer only has the microphone and the
// speakers. Nothing secret is stored here. The server's address is in server.json, set when the app is built.
const { app, BrowserWindow, session, shell } = require("electron");
const path = require("node:path");

const SERVER = (process.env.VAANI_SERVER || require("./server.json").url).replace(/\/+$/, "");
const ORIGIN = new URL(SERVER).origin;
if (!ORIGIN.startsWith("https://") && !/^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(ORIGIN)) throw new Error("The server must use https");

// Vaani's answer should play out loud without an extra click.
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
// Its own settings folder, apart from the Mac app's (which keeps local keys and data).
app.setPath("userData", path.join(app.getPath("appData"), "Vaani Desktop"));
if (!app.requestSingleInstanceLock()) app.quit();

let win, retry;
function load() { clearTimeout(retry); win.loadURL(SERVER + "/"); }
function createWindow() {
  win = new BrowserWindow({
    width: 1240, height: 840, minWidth: 900, minHeight: 620, title: "Vaani", backgroundColor: "#f1f3f5", autoHideMenuBar: true,
    icon: path.join(__dirname, "build/icon.png"),
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  // Only Vaani's own server may open in this window; any other link opens in the normal browser.
  win.webContents.on("will-navigate", (e, url) => {
    if (url.startsWith(ORIGIN + "/") || url.startsWith("file://")) return;
    e.preventDefault(); if (/^(https:|mailto:)/.test(url)) shell.openExternal(url);
  });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^(https:|mailto:)/.test(url)) shell.openExternal(url); return { action: "deny" }; });
  // No internet or the server is down: say so, and keep trying every few seconds.
  win.webContents.on("did-fail-load", (_e, code, _desc, url, isMain) => {
    if (!isMain || code === -3 || !url.startsWith(ORIGIN)) return;
    win.loadFile(path.join(__dirname, "offline.html"));
    retry = setTimeout(load, 5000);
  });
  load();
}

app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(() => {
  const ses = session.defaultSession;
  // The page knows it is inside the desktop app, so it sends speech to the server to be heard.
  ses.setUserAgent(`${ses.getUserAgent()} VaaniDesktop/${app.getVersion()}`);
  // The microphone (and playing sound) is allowed for Vaani's server only; everything else is refused.
  const ours = (u) => { try { return new URL(u).origin === ORIGIN; } catch { return false; } };
  ses.setPermissionRequestHandler((wc, perm, cb, details) => cb(perm === "media" && ours(details.requestingUrl || wc.getURL())));
  ses.setPermissionCheckHandler((wc, perm, origin) => perm === "media" && ours(origin || wc?.getURL()));
  createWindow();
});
app.on("window-all-closed", () => app.quit());
