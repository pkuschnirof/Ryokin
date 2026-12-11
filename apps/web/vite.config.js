import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The console is served separately from the engine in development; VITE_RYOKIN_API points it
// somewhere else when needed. There is no proxy: the engine answers with permissive CORS
// headers, and a proxy would obscure which origin a call reached.
export default defineConfig({
  plugins: [react()],
  server: { port: 5190, strictPort: false },
  build: { outDir: 'dist', sourcemap: true },
});
