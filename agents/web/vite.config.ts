import { defineConfig } from 'vite';
import { defineBuild } from '../../tools/build-info.ts';

export default defineConfig({ define: defineBuild() });
