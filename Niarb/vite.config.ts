import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
	plugins: [react()],
	resolve: {
		dedupe: ["react", "react-dom", "three", "@react-three/fiber", "@react-three/drei"],
	},
	root: "src/mainview",
	build: {
		outDir: "../../dist",
		emptyOutDir: true,
		rollupOptions: {
			output: {
				manualChunks: {
					three: ["three", "@react-three/fiber", "@react-three/drei"],
					recharts: ["recharts"],
					vendor: ["react", "react-dom", "zustand"],
				},
			},
		},
	},
	server: {
		port: 5173,
		strictPort: true,
	},
});
