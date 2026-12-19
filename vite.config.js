import { defineConfig } from 'vite';

const headers={'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'};
export default defineConfig({
  server:{headers},
  preview:{headers},
  build: {
    license: true,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'three-core', test: /three[\\/]build[\\/]three\.core\.js$/, includeDependenciesRecursively: false },
            { name: 'three-webgl', test: /three[\\/]build[\\/]three\.module\.js$/, includeDependenciesRecursively: false },
          ],
        },
      },
    },
  },
});
