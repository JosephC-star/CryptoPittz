// Separate local build; never included in the public website's build entries.
import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({plugins:[react()],publicDir:false,
  build:{outDir:'dist-publisher',rollupOptions:{input:new URL('./publisher-devnet.html',import.meta.url).pathname}},
  resolve:{alias:[{find:/^@multiversx\/sdk-core$/,replacement:new URL('./src/features/oox/sdk-core-browser.js',import.meta.url).pathname}]},
  define:{global:'globalThis'},
});
