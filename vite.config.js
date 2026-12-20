import { defineConfig } from 'vite';

import {execFileSync} from 'node:child_process';

function revision(){
  if(/^[0-9a-f]{40}$/.test(process.env.GITHUB_SHA))return process.env.GITHUB_SHA;
  try{
    const git=(...args)=>execFileSync('git',args,{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
    const sha=git('rev-parse','HEAD');
    if(/^[0-9a-f]{40}$/.test(sha))return sha+(git('status','--porcelain')?'-dirty':'');
  }catch{/* ZIP 배포본은 버전 미확인으로 남긴다. */}
  return null;
}
const headers={'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'};
export default defineConfig({
  define:{__BUILD_REVISION__:JSON.stringify(revision())},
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
