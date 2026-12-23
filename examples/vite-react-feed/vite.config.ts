import { pulseNotifyVitePlugin } from "@orbital-stellar/pulse-notify/vitePlugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), pulseNotifyVitePlugin()],
});
