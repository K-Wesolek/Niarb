import { BrowserWindow, Updater, Utils } from "electrobun/bun";

const DEV_SERVER_PORT = 5173;
const DEV_SERVER_URL = `http://localhost:${DEV_SERVER_PORT}`;
const PYTHON_BACKEND_PORT = 8645;

// ===== Python Backend Management =====

let pythonProcess: ReturnType<typeof Bun.spawn> | null = null;

async function startPythonBackend(): Promise<boolean> {
	const backendPath = new URL("../../backend/server.py", import.meta.url).pathname;

	try {
		// Check if backend is already running
		const res = await fetch(`http://localhost:${PYTHON_BACKEND_PORT}/health`, {
			method: "GET",
			signal: AbortSignal.timeout(2000),
		});
		if (res.ok) {
			console.log("Python backend already running");
			return true;
		}
	} catch {
		// Not running, start it
	}

	try {
		// The backend runs on exactly ONE interpreter: the project venv at
		// ./.venv (Python 3.10), pinned by backend/requirements.txt.
		// Keep this in sync with run_backend.sh.
		// NIARB_PYTHON lets a self-contained build point at its own bundled
		// interpreter; everything else keeps using the project venv.
		const venvPython =
			process.env.NIARB_PYTHON ||
			new URL("../../.venv/bin/python", import.meta.url).pathname;
		if (!(await Bun.file(venvPython).exists())) {
			console.error(
				`Python venv not found at ${venvPython}.\n` +
					"Create it first (see backend/requirements.txt):\n" +
					"  /usr/bin/python3.10 -m venv --without-pip .venv\n" +
					"  curl -sS https://bootstrap.pypa.io/pip/get-pip.py | .venv/bin/python\n" +
					"  .venv/bin/python -m pip install -r backend/requirements.txt",
			);
			return false;
		}
		const pythonExecutable = venvPython;

		console.log(`Starting Python backend using: ${pythonExecutable}`);

		pythonProcess = Bun.spawn([pythonExecutable, backendPath], {
			env: {
				...process.env,
				NIARB_PORT: String(PYTHON_BACKEND_PORT),
			},
			stdout: "pipe",
			stderr: "pipe",
		});

		// Wait for backend to be ready
		for (let i = 0; i < 30; i++) {
			await Bun.sleep(1000);
			try {
				const res = await fetch(
					`http://localhost:${PYTHON_BACKEND_PORT}/health`,
					{ signal: AbortSignal.timeout(2000) },
				);
				if (res.ok) {
					console.log("Python backend started successfully");
					return true;
				}
			} catch {
				// Keep waiting
			}
		}

		console.error("Python backend failed to start within timeout");
		return false;
	} catch (err) {
		console.error("Failed to spawn Python backend:", err);
		return false;
	}
}

function stopPythonBackend() {
	if (pythonProcess) {
		pythonProcess.kill();
		pythonProcess = null;
		console.log("Python backend stopped");
	}
}

// ===== Main Window =====

async function getMainViewUrl(): Promise<string> {
	// ./niarb launches the built app: always load the bundled views, never a
	// dev server — a Vite client reloads the page when its socket drops (e.g.
	// after the machine sleeps), and a foreign server on :5173 would be loaded.
	if (process.env.NIARB_STANDALONE === "1") {
		return "views://mainview/index.html";
	}
	const channel = await Updater.localInfo.channel();
	if (channel === "dev") {
		try {
			await fetch(DEV_SERVER_URL, { method: "HEAD" });
			console.log(`HMR enabled: Using Vite dev server at ${DEV_SERVER_URL}`);
			return DEV_SERVER_URL;
		} catch {
			console.log(
				"Vite dev server not running. Run 'bun run dev:hmr' for HMR support.",
			);
		}
	}
	return "views://mainview/index.html";
}

// Start Python backend
startPythonBackend().then((success) => {
	if (!success) {
		console.warn(
			"Python backend not available. Preprocessing and analysis will be disabled.",
		);
	}
});

// Create the main application window
const url = await getMainViewUrl();

const mainWindow = new BrowserWindow({
	title: "Niarb — fMRI & MRI preprocessing, visualisation and analysis",
	url,
	frame: {
		width: 1400,
		height: 900,
		x: 100,
		y: 100,
	},
});

// Quit the app when the main window is closed
mainWindow.on("close", () => {
	stopPythonBackend();
	Utils.quit();
});

console.log("Niarb app started!");
