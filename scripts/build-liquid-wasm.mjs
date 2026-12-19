// Emscripten 6.0.9의 LLVM 도구로 외부 런타임이 없는 선택 모듈을 생성한다.
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,unlinkSync,rmdirSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
const dir=mkdtempSync(join(tmpdir(),'liquid-')),obj=join(dir,'pbf.o');
const path='src/simulation/liquid/wasm/pbf';
try{
  execFileSync('clang',['--target=wasm32','-O3','-ffreestanding','-fno-exceptions','-fno-rtti','-matomics','-mbulk-memory','-c',path+'.cpp','-o',obj]);
  execFileSync('wasm-ld',['--no-entry','--import-memory','--shared-memory','--max-memory=268435456','--export=solve','--strip-all',obj,'-o',path+'.wasm']);
  console.log(createHash('sha256').update(readFileSync(path+'.wasm')).digest('hex'));
}finally{
  if(existsSync(obj))unlinkSync(obj);
  rmdirSync(dir);
}
