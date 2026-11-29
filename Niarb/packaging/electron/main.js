/**
 * Niarb — Electron wrapper for the packaged (AppImage) build.
 *
 * This process owns nothing but the window. The backend is already running and
 * healthy by the time Electron starts (AppRun waits for /health and passes the
 * URL in NIARB_URL), and AppRun stops the backend when this window exits.
 *
 * Kept deliberately thin: the UI is the same page the browser mode loads, so
 * there is no preload bridge and no node integration to keep in sync.
 */
const { app, BrowserWindow, Menu, shell } = require("electron");
const path = require("path");

const TARGET = process.env.NIARB_URL || "http://127.0.0.1:8645";
const ORIGIN = new URL(TARGET).origin;

let win = null;
let splash = null;
let engine = null;          // the backend child process, when this process owns it
let engineLog = [];         // last lines, shown if it never comes up
let quitting = false;
const OWN_ENGINE = Boolean(process.env.NIARB_PY && process.env.NIARB_SERVER);
const LOG_DIR = process.env.NIARB_LOG_DIR || path.join(require("os").homedir(), ".niarb", "logs");
const MAX_ATTEMPTS = 3;


// Zoom. Chromium stores the level per origin in the user-data dir, so a bad
// value survives restarts — which is exactly how a window ends up stuck tiny.
const ZOOM_MIN = -4;   // ~48%
const ZOOM_MAX = 5;    // ~250%
const ZOOM_STEP = 0.5;

// The window shell speaks the interface's default language (Polish) before
// the page loads; NIARB_LANG=en switches it. The page has its own PL/EN toggle.
const PL = (process.env.NIARB_LANG || "pl").toLowerCase() !== "en";
const L = (pl, en) => (PL ? pl : en);

function setZoom(level) {
	if (!win) return;
	win.webContents.setZoomLevel(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, level)));
}

function zoomBy(delta) {
	if (!win) return;
	setZoom(win.webContents.getZoomLevel() + delta);
}

function buildMenu() {
	// The default menu ships an Electron "Help" section that points at
	// electronjs.org — wrong app, and a live link in an offline tool.
	const template = [
		{
			label: "Niarb",
			submenu: [
				{ role: "reload" },
				{ role: "forceReload" },
				{ type: "separator" },
				{ role: "toggleDevTools" },
				{ type: "separator" },
				{ role: "quit" },
			],
		},
		{
			label: L("Widok", "View"),
			submenu: [
				// NOT the zoomIn/zoomOut roles: their default accelerator is
				// CommandOrControl+Plus, and on a normal keyboard layout "+"
				// needs Shift — so Ctrl+- shrank the window and Ctrl+= could
				// never undo it. Explicit accelerators, explicit clamping.
				{ label: L("Rzeczywisty rozmiar", "Actual size"), accelerator: "CommandOrControl+0", click: () => setZoom(0) },
				{ label: L("Powiększ", "Zoom in"), accelerator: "CommandOrControl+=", click: () => zoomBy(ZOOM_STEP) },
				{ label: L("Pomniejsz", "Zoom out"), accelerator: "CommandOrControl+-", click: () => zoomBy(-ZOOM_STEP) },
				{ type: "separator" },
				{ role: "togglefullscreen" },
			],
		},
		{
			label: "Edit",
			submenu: [
				{ role: "undo" },
				{ role: "redo" },
				{ type: "separator" },
				{ role: "cut" },
				{ role: "copy" },
				{ role: "paste" },
				{ role: "selectAll" },
			],
		},
	];
	Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------------------------------------------------------------- splash
const LOGO = `<svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="#2bb6a3" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z"/><path d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z"/><path d="M15 13a4.5 4.5 0 0 1-3-4 4.5 4.5 0 0 1-3 4"/></svg>`;

function splashHtml(state) {
	const esc = (t) => String(t).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
	const err = state.error
		? `<div class="err"><b>${L("Silnik analityczny Niarb nie uruchomił się.", "Niarb's analysis engine did not start.")}</b><p>${esc(state.error)}</p>
		   <pre>${esc(state.log || "")}</pre>
		   <p class="small">${L("Pełny dziennik", "Full log")}: ${esc(LOG_DIR)}/engine.log</p>
		   <div class="row"><a href="niarb://retry">${L("Spróbuj ponownie", "Try again")}</a><a href="niarb://logs">${L("Otwórz folder dziennika", "Open the log folder")}</a><a href="niarb://quit">${L("Zakończ", "Quit")}</a></div></div>`
		: `<div class="bar"><span></span></div><p class="msg">${esc(state.message)}</p>`;
	return `<!doctype html><meta charset="utf-8"><style>
	body{margin:0;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;
	background:#0e1318;color:#c7d0db;font:14px system-ui,sans-serif;-webkit-user-select:none;user-select:none}
	h1{font-size:28px;margin:10px 0 2px;color:#fff;letter-spacing:.5px}.tag{color:#8f9baa;margin:0 0 26px}
	.bar{width:260px;height:4px;border-radius:4px;background:#232c38;overflow:hidden}
	.bar span{display:block;height:100%;width:40%;background:#2bb6a3;border-radius:4px;animation:s 1.2s ease-in-out infinite}
	@keyframes s{0%{margin-left:-40%}100%{margin-left:100%}}.msg{color:#8f9baa;margin-top:14px;font-size:13px}
	.err{max-width:560px;text-align:left}.err pre{background:#070a0d;border:1px solid #232c38;border-radius:6px;padding:8px;
	max-height:150px;overflow:auto;font-size:11px;color:#e06b60;white-space:pre-wrap}.small{color:#8f9baa;font-size:12px}
	.row{display:flex;gap:8px;margin-top:10px}.row a{background:#16242b;border:1px solid #2bb6a3;color:#5fd0f5;padding:6px 12px;
	border-radius:6px;text-decoration:none}.row a:first-child{background:#2bb6a3;color:#04201c}</style>
	${LOGO}<h1>Niarb</h1><p class="tag">${L("Poznaj i wykonaj przetwarzanie wstępne fMRI", "Learn and run fMRI preprocessing")}</p>${err}`;
}

function showSplash(state) {
	if (!splash) {
		splash = new BrowserWindow({
			width: 620, height: 420, frame: false, resizable: false, show: false, center: true,
			backgroundColor: "#0e1318", icon: path.join(__dirname, "niarb.png"),
			webPreferences: { nodeIntegration: false, contextIsolation: true },
		});
		splash.once("ready-to-show", () => splash && splash.show());
		splash.on("closed", () => { splash = null; if (!win && !quitting) app.quit(); });
		splash.webContents.on("will-navigate", (e, url) => {
			e.preventDefault();
			if (url === "niarb://retry") startEngine(1);
			else if (url === "niarb://logs") shell.openPath(LOG_DIR);
			else if (url === "niarb://quit") app.quit();
		});
	}
	splash.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(splashHtml(state)));
}

// ---------------------------------------------------------------- engine
function healthy() {
	return new Promise((resolve) => {
		const req = require("http").get(`${TARGET}/health`, { timeout: 2000 }, (res) => {
			res.resume();
			resolve(res.statusCode === 200);
		});
		req.on("error", () => resolve(false));
		req.on("timeout", () => { req.destroy(); resolve(false); });
	});
}

function stopEngine() {
	if (engine && engine.exitCode === null) {
		try { engine.kill("SIGTERM"); } catch (_) { /* already gone */ }
	}
	engine = null;
}

async function startEngine(attempt) {
	showSplash({ message: attempt === 1
		? L("Uruchamianie silnika analitycznego Niarb…", "Starting Niarb's analysis engine…")
		: L(`Ponowne uruchamianie silnika analitycznego (próba ${attempt} z ${MAX_ATTEMPTS})…`, `Restarting the analysis engine (attempt ${attempt} of ${MAX_ATTEMPTS})…`) });
	if (!OWN_ENGINE) return waitForEngine(attempt, Date.now());
	stopEngine();
	const fs = require("fs");
	fs.mkdirSync(LOG_DIR, { recursive: true });
	const log = fs.createWriteStream(path.join(LOG_DIR, "engine.log"), { flags: "a" });
	log.write(`--- ${new Date().toISOString()} engine start (attempt ${attempt}) ---\n`);
	engineLog = [];
	engine = require("child_process").spawn(process.env.NIARB_PY, [process.env.NIARB_SERVER], {
		cwd: path.dirname(process.env.NIARB_SERVER),
		// The engine watches this pid and exits if the window process disappears.
		env: { ...process.env, NIARB_PARENT_PID: String(process.pid) },
		stdio: ["ignore", "pipe", "pipe"],
	});
	const keep = (buf) => {
		log.write(buf);
		engineLog.push(...String(buf).split("\n").filter(Boolean));
		engineLog = engineLog.slice(-30);
	};
	engine.stdout.on("data", keep);
	engine.stderr.on("data", keep);
	const me = engine;
	engine.on("exit", (code) => {
		log.write(`--- engine exited (${code}) ---\n`);
		if (quitting || me !== engine) return;
		engine = null;
		// The engine died while the app was open: start it again, once per minute at most.
		if (win) {
			win.webContents.executeJavaScript("void 0").catch(() => {});
			setTimeout(() => !quitting && startEngine(1).then(() => win && win.reload()), 1000);
		}
	});
	return waitForEngine(attempt, Date.now(), me);
}

async function waitForEngine(attempt, t0, proc) {
	const deadline = t0 + 120000;
	while (Date.now() < deadline) {
		if (await healthy()) return openMain();
		if (OWN_ENGINE && proc && proc.exitCode !== null) break;
		await new Promise((r) => setTimeout(r, 400));
	}
	if (attempt < MAX_ATTEMPTS) return startEngine(attempt + 1);
	showSplash({
		error: L(`Nie odpowiedział pod adresem ${TARGET} po ${MAX_ATTEMPTS} próbach.`, `It did not answer at ${TARGET} after ${MAX_ATTEMPTS} attempts.`),
		log: engineLog.join("\n"),
	});
}

function openMain() {
	if (win) {
		if (splash) splash.close();
		return;
	}
	createWindow();
}

function createWindow() {
	win = new BrowserWindow({
		width: 1400,
		height: 900,
		minWidth: 1024,
		minHeight: 700,
		title: "Niarb",
		icon: path.join(__dirname, "niarb.png"),
		backgroundColor: "#0e1318",
		show: false,
		autoHideMenuBar: true,
		webPreferences: {
			nodeIntegration: false,
			contextIsolation: true,
			spellcheck: false,
		},
	});

	win.once("ready-to-show", () => {
		win.show();
		if (splash) splash.close();
	});
	win.on("closed", () => {
		win = null;
	});

	// Anything that is not our own backend belongs in the system browser, not
	// in this window — an offline tool should never silently navigate away.
	win.webContents.setWindowOpenHandler(({ url }) => {
		if (!url.startsWith(ORIGIN)) shell.openExternal(url);
		return { action: "deny" };
	});
	win.webContents.on("will-navigate", (event, url) => {
		if (!url.startsWith(ORIGIN)) {
			event.preventDefault();
			shell.openExternal(url);
		}
	});

	// The menu already owns Ctrl+= / Ctrl+- / Ctrl+0. This covers the spellings
	// it cannot match: Ctrl+Shift+= (which arrives as "+"), and the numpad.
	win.webContents.on("before-input-event", (event, input) => {
		if (input.type !== "keyDown" || !(input.control || input.meta)) return;
		if (input.key === "+" || input.key === "Add") {
			zoomBy(ZOOM_STEP);
			event.preventDefault();
		} else if (input.key === "_" || input.key === "Subtract") {
			zoomBy(-ZOOM_STEP);
			event.preventDefault();
		}
	});

	// Ctrl + scroll wheel, same clamping as the keyboard.
	win.webContents.on("zoom-changed", (_event, direction) => {
		zoomBy(direction === "in" ? ZOOM_STEP : -ZOOM_STEP);
	});

	// Self-heal: a level outside the range above can only come from the build
	// whose Ctrl+= did not work, where Ctrl+- was the only thing that did. Snap
	// such a window back to 100% rather than to the nearest limit — the limit
	// is still unreadably small, and the user's way out was what broke.
	win.webContents.on("did-finish-load", () => {
		const level = win.webContents.getZoomLevel();
		if (level < ZOOM_MIN || level > ZOOM_MAX) setZoom(0);
	});

	win.loadURL(TARGET).catch(() => {
		showSplash({ error: L(`Okno nie mogło wczytać ${TARGET}.`, `The window could not load ${TARGET}.`), log: engineLog.join("\n") });
	});
}

// One Niarb at a time: two instances would share ~/niarb-output and confuse the
// session. A second launch only brings the first window forward.
if (!app.requestSingleInstanceLock()) {
	app.quit();
} else {
	app.on("second-instance", () => {
		const w = win || splash;
		if (w) {
			if (w.isMinimized()) w.restore();
			w.focus();
		}
	});
	app.on("ready", () => {
		buildMenu();
		void startEngine(1);
	});
}

for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) {
	process.on(sig, () => { quitting = true; stopEngine(); app.quit(); });
}
process.on("exit", stopEngine);

app.on("before-quit", () => {
	quitting = true;
	stopEngine();
});
app.on("window-all-closed", () => app.quit());
app.on("activate", () => {
	if (win === null && !splash) void startEngine(1);
});
