import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

// https://vitejs.dev/config/
const serverTarget = process.env.XORDLE_DEV_SERVER || 'http://localhost:3300';

export default defineConfig({
    server: {
        port: 3000,
        proxy: {
            '/api/session': serverTarget,
            '/socket': { target: serverTarget, ws: true },
        },
    },
    resolve: {
        alias: {
            '@': fileURLToPath(new URL('./src', import.meta.url)),
        },
    },
    plugins: [react()],
});
