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

// Zoom. Chromium stores the level per origin in the user-data dir, so a bad
// value survives restarts — which is exactly how a window ends up stuck tiny.
const ZOOM_MIN = -4;   // ~48%
const ZOOM_MAX = 5;    // ~250%
const ZOOM_STEP = 0.5;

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
			label: "View",
			submenu: [
				// NOT the zoomIn/zoomOut roles: their default accelerator is
				// CommandOrControl+Plus, and on a normal keyboard layout "+"
				// needs Shift — so Ctrl+- shrank the window and Ctrl+= could
				// never undo it. Explicit accelerators, explicit clamping.
				{ label: "Actual size", accelerator: "CommandOrControl+0", click: () => setZoom(0) },
				{ label: "Zoom in", accelerator: "CommandOrControl+=", click: () => zoomBy(ZOOM_STEP) },
				{ label: "Zoom out", accelerator: "CommandOrControl+-", click: () => zoomBy(-ZOOM_STEP) },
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

function load(attempt = 0) {
	win.loadURL(TARGET).catch(() => {
		if (attempt < 20) setTimeout(() => load(attempt + 1), 500);
		else win.loadURL(
			"data:text/html," +
			encodeURIComponent(
				`<body style="background:#0b0f19;color:#e5e7eb;font:14px system-ui;padding:3rem">
				 <h2>Niarb could not reach its backend</h2>
				 <p>Tried ${TARGET}. Start the AppImage from a terminal to see why.</p></body>`,
			),
		);
	});
}

function createWindow() {
	win = new BrowserWindow({
		width: 1400,
		height: 900,
		minWidth: 1024,
		minHeight: 700,
		title: "Niarb — fMRI & MRI preprocessing, visualisation and analysis",
		icon: path.join(__dirname, "niarb.png"),
		backgroundColor: "#0b0f19",
		show: false,
		autoHideMenuBar: true,
		webPreferences: {
			nodeIntegration: false,
			contextIsolation: true,
			spellcheck: false,
		},
	});

	win.once("ready-to-show", () => win.show());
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

	load();
}

app.on("ready", () => {
	buildMenu();
	createWindow();
});

app.on("window-all-closed", () => app.quit());
app.on("activate", () => {
	if (win === null) createWindow();
});
