# P41~P48 실시간 급수와 WebGPU 승인

[전체 순서](plan-41-80.md) · [기존 승인 규칙](supply-13-20.md) · [실측 및 중단 사례](results-13-40.md) · [다음 분야](physics-49-56.md)

목표는 빈 유리컵에 50 mL/s로 6초간 급수할 때 **같은 실행에서** 생성량·모의 진행률·화면 지연을 모두 만족하는 것이다. 제안한 인터페이스는 구현 예정이며 아래 `gpu/`와 파일명은 `src/simulation/liquid/` 기준이다. `test/`와 `scripts/`는 저장소 루트 기준이다.

## P41 병목 계측

현재 `gpu/submit.js`의 `wait`는 제출부터 매핑 완료까지의 벽시계 시간이다. 명령 대기, 커널, 복사와 호스트 알림이 섞인다. 사전 프로파일 각 1회에서 5·4 mm 순으로 대기 중앙값은 18.480·15.158 ms, 작성은 0.330·0.395 ms, 검사는 0.050·0.075 ms였다. 묶음 크기가 다르고 상세 계측은 패스를 나누므로 입자 간격별 속도 순위를 이 값으로 정하지 않는다.

- [ ] `test/liquid-profile.test.js`에서 타임스탬프 미지원, 0으로 양자화된 짧은 패스, 늦은 세대, 누락된 읽기 슬롯을 입력한다. 미측정 시간을 0으로 합치는 집계를 먼저 실패시킨다.
- [ ] `gpu/profile.js`·`gpu/submit.js`·`gpu/resident.worker.js`에 `recordBatch(key, timing)`을 둔다. `key`는 P43의 승인 키다. `timing`은 `n, requestedSteps, acceptedSteps, simulatedUs, encodeMs, submitToMapMs, inspectMs, drawMs, gpuNs, dropped`를 담는다. 호스트 시계와 GPU 시계는 각각 차분한다. [선택 기능 timestamp-query](https://www.w3.org/TR/webgpu/#timestamp-query)는 묶음 전체와 단계별 실행을 분리한다.
- [ ] 1,024입자 구간별 표본 수·중앙값·P95·최악값, 유효 스텝 비율, 재실행 비용을 남긴다. `scripts/liquid-browser-supply.mjs`에서 같은 조건으로 계측 끔·묶음·세부를 대조한다. 매핑 대기와 그 안에 포함된 GPU 시간을 중복 합산하지 않는다. 성능 판정은 상세 계측을 끈 실행만 사용한다.

## P42 작업 묶음 자동 선택

기존 `batchSizer`의 최대값은 기본 5 mm 24스텝, 4 mm 16스텝이다. 다음은 `a3cff3a` 배포용 로컬 빌드에서 4 mm 상주 고정, 일반 수면, 시드 17로 설정만 바꾼 예비 비교다. 예열 1회 뒤 기존→16→24→32와 역순으로 실행했다. P19 공식 기록과 실행 시점이 다르다.

| 설정 | 실제 6초 두 회차 생성량(mL) | 평균(mL) | 두 회차의 P95 평균(ms) |
| --- | --- | ---: | ---: |
| 기존 적응형 | 178.624 / 166.784 | 172.704 | 24.33 |
| 고정 16 | 170.816 / 173.824 | 172.320 | 26.75 |
| 고정 24 | 210.112 / 190.656 | 200.384 | 27.95 |
| 고정 32 | 195.072 / 198.080 | 196.576 | 39.03 |

24의 생성량이 16보다 약 16.3% 증가했지만 모든 회차가 수량 미달이다. 32는 두 번 모두 표시 기준도 넘었다. 고정값 지정은 기존 자동 조절도 끄므로 24를 기본값으로 확정할 근거가 부족하다.

- [ ] `test/liquid-gpu-batch.test.js`에서 32스텝이 가장 빠르지만 P95가 39 ms인 입력과 12·20·28 설정이 무시되는 입력을 재현한다. 처리량만 보고 32를 선택하거나 요청값을 조용히 대체하면 실패다.
- [ ] `gpu/batch.js`·`gpu/resident.worker.js`에서 `chooseBatch(history, budgetUs, interactive) → {cap, count, reason}`를 추가한다. 8·12·16·20·24·28·32 후보를 허용하고 기존 진단용 1·4는 유지한다. 최근 같은 입자 구간의 승인 모의 초 / 실제 초를 최대화하되 재시도 시간도 분모에 포함한다. 안전 실패·화면 지연 초과 후보를 제외한다. 표본이 부족하면 기존 상한으로 시작한다.
- [ ] 최근 20묶음 단위로 이웃 후보를 탐색하고 연속 두 구간에서 개선될 때만 승격한다. 입력 대기나 화면 지연 초과 시 즉시 낮춘다. 이동 벽은 기존 단일 스텝 경로를 유지한다. `dispatchCount`가 남은 시간과 복구 경계를 지키고 실제 적용된 상한이 로그에 남는지 확인한다.

## P43 GPU 내부 승인 후보 검사

- [ ] `test/liquid-precision-roadmap.test.js`에서 하위 행 5개 중 3번째의 압축 초과, 실패 뒤 정상처럼 보이는 행, 잘못된 입자 ID·비유한 값·비정상 시간 및 잔여량을 넣는다. 첫 2행 이외의 적분을 확정하면 실패다.
- [ ] `gpu/step.wgsl`·`gpu/submit.js`·`gpu/batch.js`에서 `{jobId, epoch, batchId, baseStep, throughSeq, configRevision}`에 대해 검사 결과 `{validPrefix, firstFailure, flags, elapsedUs, n, peak, maxCorrection}`를 만든다. 그룹별 최댓값과 첫 실패 인덱스를 별도 패스로 축약한다. 정수 체적은 각 행에서 `이전 잔여 + 유입 = 생성 수 × 단위 체적 + 미공급 + 새 잔여`를 검사한다. 긴 구간 누적값의 32비트 넘침을 피한다.
- [ ] `validPrefix`는 GPU에서 계산한 잠정 길이다. 중간 위치·속도·재고를 보존하지 않았다면 이전 승인본에서 그 길이만 재생한다. CPU 검증·복구 기록이 확정될 때만 `approvedAtMs`를 부여한다. 모든 행을 읽는 감사 경로와 길이·최초 실패·재고·스텝이 일치해야 요약 읽기를 허용한다.

## P44 다중 버퍼와 취소

- [ ] `test/liquid-async-recovery.test.js`에서 매핑 응답 역전, 슬롯 포화, 일시정지 직후 메시 선택, 로그 저장 전후 손실, 급수 중 새 컵 선택을 주입한다. 이전 세대가 표시되거나 같은 명령이 두 번 실행되면 실패다.
- [ ] `gpu/resume.js`·`gpu/resident.worker.js`·`gpu/draw.js`에서 승인본, 작업본, 표시 복사본, 읽기 슬롯의 소유자를 구별한다. 슬롯은 `free → submitted → mapped → released` 순으로 빌리고 `unmap` 후에만 재사용한다. 승인본을 덮어쓰지 않는다. 읽기 여유가 없으면 선택 통계만 생략한다.
- [ ] 최초 버전은 다음 명령의 작성과 진단 읽기만 겹친다. 후속 실험은 부모 키와 유효 길이 검사가 가능한 경우에만 잠정 작업 한 묶음을 더 허용한다. 부모 거절·입력 변경·장치 손실 시 자식도 폐기한다. GPU 작업 간 의존 순서를 지키고 복구 로그를 순차 확정한다. 예산 초과는 동기 경로로 복귀한다. 손실 전후 승인 ID, 재고, 노즐 커서, 체적, 마지막 표시를 비교한다.

## P45 이웃 목록 부분 갱신

- [ ] `test/liquid-verlet.test.js`·`test/liquid-grid-reuse.test.js`에 생성 직후 기존 입자의 역방향 누락, 해시 충돌, 삭제 후 인덱스 이동, 97번째 후보를 넣는다. CPU 전수 탐색과 각 행의 실제 이웃 ID 집합을 비교한다.
- [ ] `gpu/neighbors.js`·`gpu/contacts.wgsl`에서 반경 `2d`와 후보 반경 `2.4d`를 구분한다. 구축 기준점 대비 최대 이동 `0.199d` 미만을 양쪽 입자에 적용한다. 생성·삭제 및 기준점 갱신이 발생한 입자의 이전·새 위치 주변을 후보 반경과 이웃의 이동 여유까지 확장하고 양방향 영향 행을 수집한다. 갱신 전후의 기준 시각을 행별로 보관한다.
- [ ] 부분 목록의 완전성을 증명할 수 없거나 96개 상한 초과, 벽 이동·롤백·간격 변경이 있으면 전수 경로로 복귀한다. 잘린 목록은 폐기한다. 거리·벽 차폐는 매 평가에서 다시 검사한다. 누락과 중복이 각각 0건이고 메모리·총시간이 개선된 범위만 사용한다.

## P46 밀도와 제약 보정 커널

- [ ] `test/liquid-adaptive-pbf.test.js`에서 [4 mm 중단 기록](interrupt-19.json)을 참고해 잔차 정체와 마지막 검사 후 압축 증가를 재현한다. 평균으로 국소 초과를 가리거나 보정 중 이웃 변화가 반영되지 않으면 실패다.
- [ ] `gpu/pbf.wgsl`·`gpu/step.wgsl`·`gpu/submit.js`에서 밀도·제약 기울기 계산이 공유하는 이웃 읽기만 결합한다. 모든 작업 그룹의 결과가 필요한 보정은 다음 디스패치에서 수행한다. 현재 위치와 다음 위치를 분리하고 정지 벽·신규 입자·자유 표면별 최대 잔차와 해당 입자 ID를 저장한다.
- [ ] 4·6·8·12·16회 검사, 최대 압축 2%, 보정 변위 `0.05d` 한도를 유지한다. 정체하면 P43 승인 위치부터 시간 간격을 줄인다. 같은 시간의 수위·운동량·수지와 거절 횟수를 기준 커널과 비교한다. 누적 비용에 실패 재시도도 포함한다.

## P47 상주 DFSPH 후보

현재 `gpu/dfsph.js`는 이웃과 형상을 CPU에서 갱신한다. [DFSPH 연구](https://dankoschier.github.io/resources/papers/BK17.pdf)의 밀도와 속도 발산 제약을 기존 CPU `dfsph.js`와 같은 순서·단위로 대조한다.

- [ ] `test/liquid-dfsph.test.js`·`test/liquid-solver-comparison.test.js`에서 정지 수조, 압축하는 입자 쌍, 이웃 부족, 시간 간격 변경과 재시작을 검사한다. 밀도만 맞고 속도 발산이 남는 경우를 거절한다.
- [ ] `gpu/dfsph.js`·`gpu/dfsph.wgsl`·`gpu/integrate.js`에서 `solveStep(state, dt) → {densityError, divergenceError, iterations, accepted}`를 구현한다. 이웃·밀도·기울기 제곱합으로 압력 계수를 만들고 비압력 힘 예측 뒤 밀도 보정, 위치 전진과 이웃 갱신, 속도 발산 보정을 진행한다. 두 반복의 종료값과 상한은 CPU 기준 설정에서 읽어 기록한다. 분모 퇴화와 비유한 결과는 거절한다.
- [ ] 이전 해의 압력 초기값은 동일한 형상·입자 ID에서만 시간 간격을 환산해 재사용한다. 경계·입자 구성이 바뀌면 재초기화한다. CPU DFSPH와 동일한 사례로 수치 대조 후 PBF와 총시간을 비교한다. 지원하지 않는 경우 기존 PBF를 별도 실행하며 도중에 해석기를 혼합하지 않는다.

## P48 실제 급수와 표시 재검증

- [ ] `test/liquid-qualification.test.js`·`test/liquid-realtime-validation.test.js`에서 293.952 mL 반올림, 승인 지연, 자동 요청의 CPU 대체, 화면만 반복, 실제 및 모의 시험의 서로 다른 Worker를 검출한다. `qualification.js`·`scripts/liquid-browser-supply.mjs`에서 처음 클릭과 명령 적용 후의 시계를 분리한다.
- [ ] [P19 원래 기준](supply-13-20.md#p19-실제-6초-급수-판정)을 유지한다. 5·4 mm × 상주 고정·자동별 예열 후 실제 5회, 모의 5회, 단기 대조 2회와 전 구간 감사를 시행한다. 6초 안에 승인된 생성량 294~306 mL, 진행률 ≥98%, 새 승인 화면 ≥30 FPS, 간격 P95 ≤1,000/30 ms가 같은 회차에 3/5 이상이고 모든 안전 조건이 필요하다. 4 mm 모의 종료량 299.968 mL와 잔여 0.032 mL를 따로 남긴다.
- [ ] 안정성 목표는 5 mm 5/5 통과, 장기 10/10이다. 고급 표시는 새 승인 화면 ≥60 FPS와 P95 ≤1,000/60 ms를 함께 요구한다. 20 ms는 중간 목표다. 모의 시험·기한 뒤 승인·보간 화면은 실제 통과 수에 넣지 않는다. 고정된 카메라와 별도로 탭 왕복·일시정지·배수·장치 복구를 검증한다.

### 기존 명령

일반 로컬 빌드에서 Chrome과 `playwright-core`를 사용한다. 프로파일은 원인 분석 전용이다. 묶음 후보별 상한과 실제 적용값 기록은 P42에서 추가한다.

```sh
npm run build
node scripts/check-liquid-browser.mjs --first
node scripts/check-liquid-browser.mjs --mode precision --profile
node scripts/check-liquid-browser.mjs --supply --mode realtime --strict
node scripts/check-liquid-browser.mjs --supply --mode realtime --strict --auto
node scripts/check-liquid-browser.mjs --supply --mode precision --strict
node scripts/check-liquid-browser.mjs --supply --mode precision --strict --auto
node scripts/check-liquid-browser.mjs --mode precision --recovery
```
