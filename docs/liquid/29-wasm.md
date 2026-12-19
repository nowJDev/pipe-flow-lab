# 액체 유동 29단계 · WebAssembly 병렬 계산

[전체 계획](README.md#실시간-급수와-수면-개선-계획) · [공통 설계](../simulation-design.md#12-실시간-급수와-수면-개발-설계) · [이전 단계](28-classification.md) · [다음 단계](30-solver-comparison.md)

**개발 목표** — 공유 메모리가 지원되면 CPU 병렬 계산 비용을 비교한다.

## 선택과 배포

[22단계](22-execution.md)의 CPU 후보에 `wasm-threaded`를 추가한다. 처음에는 단상 PBF의 이웃 집계와 위치 보정만 병렬화하고 벽 질의·명령·계측은 기존 Worker에 둔다. 전체 스텝이 느리면 JavaScript CPU를 유지한다. GPU 미지원이 곧 공유 메모리 지원을 뜻하지 않는다.

- `globalThis.crossOriginIsolated`, `SharedArrayBuffer`, 공유 `WebAssembly.Memory` 생성, 모듈 및 하위 Worker 시작을 차례로 검사한다. 하나라도 실패하면 자원을 정리하고 같은 조건으로 JavaScript를 사용한다. 스레드 빌드 하나를 단일 스레드로 다시 여는 방식은 사용하지 않는다. [Emscripten 스레드 안내](https://emscripten.org/docs/porting/pthreads.html)를 따른다.
- 개발·미리보기 서버와 배포 환경에서 [교차 출처 격리 조건](https://developer.mozilla.org/en-US/docs/Web/API/Window/crossOriginIsolated)을 검토한다. 로컬 시험에서는 `Cross-Origin-Opener-Policy: same-origin`과 `Cross-Origin-Embedder-Policy: require-corp` 조합을 쓴다. 다른 탭의 폰트, Worker와 동적 모듈도 확인한다. 헤더 변경이 불가능한 호스팅에서는 기존 경로를 유지한다.
- `scripts/build-liquid-wasm.mjs`에서 고정한 Emscripten 도구 버전·옵션·출력 해시와 사용 조건을 기록한다. 모듈과 Worker는 동일 출처에서 지연 로드한다. 배포 검사에 `application/wasm`을 포함한다. 일반 `npm run build`와 `start.bat`은 선택 모듈 없이도 동작해야 한다. 설치 시 사용자 PC에 컴파일러를 요구하지 않는다.

## 병렬 스텝

`createPool(capacity, workers)`가 위치·속도·이웃 오프셋과 인덱스·승수·보정량을 위한 고정 메모리 영역을 검증한다. 배정 가능한 논리 코어 수에서 한 개를 남기고 2·4·8개 이하 후보를 실측한다. 코어가 부족하면 단일 JS로 간다.

1. 기존 차폐 판정을 통과한 쌍을 양방향 목록으로 만들고 입자 ID 순서를 고정한다. 각 스레드는 자기 출력 행만 기록한다. 쌍 단위로 양쪽 배열에 동시 가산하지 않는다.
2. 밀도와 승수 계산 → 전체 동기화 → 위치 변화 계산 → 동기화 → 호스트 벽 투영 순으로 처리한다. 축약은 고정 순서로 합친다. 화면 스레드는 대기시키지 않는다.
3. `jobId, generation, step`이 일치하는 완료 신호만 수용한다. 타임아웃·취소·스레드 실패 때 작업 풀을 폐기하고 마지막 승인 상태에서 미완료 스텝만 다시 계산한다. 주고받은 복사 비용과 동기화 시간을 측정에 포함한다.

## 구현과 검증 순서

[구현 결과와 검증 범위](results-21-33.md)에서 실제 지원 조건과 미달 항목을 확인할 수 있다.

- [ ] `test/liquid-wasm.test.js`에 공유 메모리 없음, 잘못된 오프셋, 도중에 멈춘 하위 Worker, 늦은 완료 신호와 스레드별 결과 비교를 넣는다.
- [x] `node --test test/liquid-wasm.test.js`에서 위 실패를 확인한 뒤 `wasm/pool.js`와 `wasm/pbf.cpp`를 추가하고 `runner.js`, `liquid.worker.js`, 루트의 `vite.config.js`와 빌드 도구에 선택 경로를 연결한다.
- [x] `node --test test/liquid-wasm.test.js test/liquid-pbf.test.js test/liquid-backend.test.js test/liquid-collision.test.js`를 실행한다. 미지원 시 JS에서 동일 입력을 이어 간다. 동일한 짧은 스텝 열에서 생성 수가 같고 위치 RMS 차이가 0.01d 이내인 후보만 성능 비교에 넣는다.
- [ ] 헤더가 있는 환경과 없는 환경에서 배포본을 열고 스레드 수·로드 실패 사유·중단과 재실행을 확인한다. 3개 탭과 시작 배치 파일도 검사한다.
- [ ] [공통 검사와 기록](README.md#단계별-완료-기준)을 마치고 29단계 코드·시험·판정을 함께 커밋한다.
