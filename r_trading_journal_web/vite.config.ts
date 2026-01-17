import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react-swc';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    extensions: ['.js', '.jsx', '.ts', '.tsx', '.json'],
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  optimizeDeps: {
    include: [
      '@mui/material',
      '@mui/x-date-pickers',
      '@mui/x-date-pickers/AdapterDateFnsV3',
      '@mui/x-date-pickers/DateTimePicker',
      '@mui/x-date-pickers/LocalizationProvider',
      '@emotion/react',
      '@emotion/styled',
      'date-fns',
      'react-is',
    ],
    esbuildOptions: {
      // Some MUI packages need this
      target: 'esnext',
    },
  },
  build: {
    target: 'esnext',
    outDir: 'build',
  },
  server: {
    port: 3000,
    open: true,
  },
  ssr: {
    // Force these packages to be bundled for SSR as well
    noExternal: ['@mui/*', '@emotion/*'],
  },
});
