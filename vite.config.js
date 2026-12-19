import { defineConfig } from 'vite';

export default defineConfig({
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
