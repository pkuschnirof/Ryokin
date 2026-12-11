import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The console is served separately from the engine in development; VITE_RYOKIN_API points it
// somewhere else when needed. There is no proxy on purpose: the engine already answers with
// permissive CORS headers, and a proxy would hide which origin a call actually went to.
export default defineConfig({
  plugins: [react()],
  server: { port: 5190, strictPort: false },
  build: { outDir: 'dist', sourcemap: true },
});
