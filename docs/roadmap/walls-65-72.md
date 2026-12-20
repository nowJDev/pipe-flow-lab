# 원통 압력과 양력, 설비 벽면 격자 및 WebGPU 성능 설계

[전체 순서](plan-41-80.md) · [기존 인수 조건](walls-31-36.md) · [기준 실행 결과](walls-results.md)

P65~P72의 개발 계획이다. 기준 버전은 `a3cff3a`다. 파일명만 적은 모듈은 `src/simulation/flow/` 아래에 있다. 함수 추가와 출력 필드 확장은 제안이다. 각 순위에서 먼저 지정한 시험을 추가해 실패를 재현하고, 변경 후 `node --test` 뒤에 해당 파일 경로를 넣어 검사한다.

## P65 원통 압력 탐침의 전체 격자 검증

[기준 시간창](dfg-browser.json)에서 DFG Re 20 원통의 20셀 압력차 상대 오차는 1.269381%였다. 사전 진단에서는 기존 선택지 `probeRule='both'`로 160,000스텝씩 3회 계산해 매회 0.116742477 Pa, 상대 오차 0.661750%를 얻었다. 기준값은 0.11752016697 Pa다. 한 격자의 탐침 변경 결과이며, 이 진단은 저장된 기준 시간창이나 전체 등급 판정에 합치지 않는다.

- [ ] `test/flow-observation.test.js`와 `test/flow-regrade.test.js`에 이차 압력장, 반 셀 원점 이동, 고체가 섞인 표본, 20셀만 통과한 결과를 넣는다. 고체를 0으로 대체하거나 일부 격자만으로 전체 통과를 반환하면 실패다.
- `observation.js`의 `probe(grid,at,u,method)`와 GPU 탐침에서 원통 앞뒤의 물리 좌표를 고정한다. 유체 측 세 셀의 가중치는 벽까지의 셀 단위 거리 t에 대해 `[(1+t)(2+t)/2, −t(2+t), t(1+t)/2]`다. 횡방향 대칭 두 쌍의 평균에 각각 9/8, −1/8을 곱한다. 두 복원 밀도의 차이에 `(0.2/u)²/3`을 곱해 Pa로 환산한다. 비유한 값이나 고체가 들어가면 무효다.
- `scripts/validate-flow.js`, `validation.js`, `scripts/check-engineering.mjs`에서 `{profile,d,trial,probeRule,originShift,window,fullGrade}`를 기록한다. 동일한 장에서 선형·횡방향·이차·결합 탐침을 비교하고 시간창에는 실제 선택한 방법을 남긴다. 결합 탐침과 원점 이동을 함께 쓰는 조합은 별도로 추가한다. 이동량은 0·0.25·0.5셀이다.
- 정밀 20·40·80·160셀, 최종 40·80·160셀 각각 3회, T*=160의 마지막 10구간을 판정한다. [P35 기준](walls-31-36.md#p35-dfg-원통의-압력차와-양력)과 P66의 수렴 검사를 만족하기 전까지 기본 선형 탐침을 유지한다. 압력차 0.5%는 최종 등급 목표다.

## P66 원통 양력과 곡면 운동량 교환

40셀 최종 등급의 양력계수 기준값은 0.010618948146, 절대 오차 한도는 0.0002다. 기준 오차 0.000257196에 대해 사전 단회 대조에서 벽면 이차 보간 0.000267165, 입구 변경 0.000252151, 출구 변경 0.000252591로 모두 미달했다. 저속 기존 기록도 0.00025160이었다. 압력 탐침의 개선을 양력 개선으로 간주하지 않는다.

- [ ] `test/d2q9.test.js`, `test/flow-series.test.js`에 중앙 대칭 원통의 순양력, 일정 압력의 닫힌 경계 합력, 중복 링크, 진동 수렴을 추가한다. 합력 상쇄 오차와 격자 수렴 판정을 독립적으로 검사한다.
- `d2q9.js`·`d2q9-gpu.js`에서 원과 링크의 실제 교점, 대체 교점 수, 링크별 운동량 교환을 보존한다. `loads.js`에 `integrateCylinderStress(samples,conditions)`를 추가한다. 물체 외향 법선 n에 대한 단위 폭 힘 `Σ(−p n + τ n) Δs`를 압력·점성으로 나눠 적분하고, 각 방향 힘을 `ρU²D/2`로 나눈다. 유체 측 속도 기울기로 점성 응력 τ를 구한다. 같은 원호를 여러 링크에서 중복 적분하지 않는다.
- 단위와 기준축을 맞춘 뒤 위·아래 합력, 보상 합산과 CPU 배정밀도 차이를 기록한다. 교점·힘 계산·원점 이동을 한 번에 하나씩 바꾸고 P65 등급과 같은 조건으로 재계산한다. 대칭 시험은 별도 제조해이며 실제 DFG의 양력은 0으로 강제하지 않는다.
- `validation.js`에서 정밀 계열의 두 연속 삼중 격자와 최종 계열의 단일 삼중 격자를 구분한다. [P36 차수와 GCI](walls-31-36.md#p36-격자-수렴과-lbm-처리-시간)를 적용해 부호 반전·반복 편차 이하의 격자 차이는 추정 보류로 둔다. 40셀을 제외해 등급을 올리지 않는다. 장기 양력 목표는 0.0001이다.

## P67 벽면 가중치의 GPU 계산과 캐시

[자동차 45° 화면 시험](wall-screen.json)의 전수 대조에서는 검색 130.47 ms, CPU 가중치 계산·참조 대조 등 16,539.92 ms, GPU QR 및 대조 633.52 ms가 기록됐다. 검색 54,962건의 불일치 0건, 같은 격자 최대 Cp 차이 약 3.72×10⁻⁶이었다. 캐시 적중은 0건이었다. 이 시간에는 검증 비용이 포함되므로 절감 시간을 미리 확정하지 않는다.

- [ ] `test/flow-wall-qr.test.js`에 동일 형상·다른 압력장, 바뀐 타일 주소와 법선, 퇴화 행렬을 넣는다. 첫 경우에는 가중치만 재사용하고 나머지에는 이전 주소 사용이나 무효 행의 성공 처리를 차단한다.
- `surface-study.js`·`wall-qr.js`·`wall-pressure-gpu.js`에 `prepareWeights(level,samples,study,planEpoch)`를 정의한다. 후보 주소, 정규화 좌표와 가중 QR에서 얻은 절편 가중치를 GPU에 보관한다. `Cp=2 Σ wᵢ(ρᵢ−1)/(3 Ulat²)`를 새 밀도장마다 다시 계산한다. 압력값 자체는 재사용하지 않는다.
- 캐시 키는 장치 세대·형상·표본 버전·격자와 원점·타일 주소 버전·반경·기저·정규화·정칙화·정밀도를 포함한다. 취소·계획 교체·장치 손실 시 참조가 끝난 버퍼를 반환한다. 랭크·조건수·증폭률이 불량한 행은 CPU 대조 후 차수 강등 또는 무효 사유를 기록한다.
- 일반 표시는 검증된 가중치를 재사용하고 정밀 진단은 부품별 고정 표본과 불량 행을 대조한다. 공식 실행은 전수 대조한다. 독립 CPU와 주소·유효성·차수 불일치 0건, 최대 Cp 차이 ≤10⁻⁴를 요구한다. 최초 생성과 재사용 시간을 분리해 P71에서 비교한다.

## P68 방향별 복원과 확대 반경 검색

현재 물리 반경 0.025D는 64·128·256·512셀에서 1.6·3.2·6.4·12.8셀이다. `adaptive.js`와 `wall-pressure.js`가 8셀 초과를 거절하므로 512셀과 이 설정을 함께 쓰는 경로는 메모리 확보만으로 열리지 않는다.

- [ ] `test/flow-wall-pressure.test.js`·`test/flow-adaptive.test.js`에 12.8셀 끝의 이웃, 얇은 날개 반대편, 인접 부품, 국소 극값 제조해를 넣는다. 8셀로 잘라 성공 처리하거나 고체를 가로질러 표본을 얻으면 실패다.
- `adaptive.js`, `wall-pressure.js`, `wall-pressure-gpu.js`, `flow.worker.js`에서 `planSupport({D,h,rNormal,rTangent,budget})`로 셀 반경과 타일 범위·메모리를 검사한다. 법선 0.025D, 두 접선 0.02D 후보에는 `(n/rNormal)²+(t₁²+t₂²)/rTangent² ≤ 1`과 유체 측 가시성 검사를 적용한다.
- 타일별 후보 수를 세고 누적합으로 주소 구간을 정한다. 한도보다 큰 구간은 나눠 처리하고 안정적인 셀 ID 순서로 결합한다. 전이층이 불충분하면 재계획한다. 표현할 수 없으면 해당 반경을 미지원으로 기록한다.
- 3.2셀·기존 확장·고정 물리·방향별 반경에서 P67 동등성과 P72 면적 기준을 검사한다. 제조해의 극값 위치와 크기, 실제 부품별 편향과 P95를 함께 비교한다. 유효 표본을 버려 MAE가 낮아진 후보는 채택하지 않는다.

## P69 희소 메모리와 타일 재사용

- [ ] `test/gpu-budget.test.js`·`test/flow-adaptive-sparse.test.js`에 이전 해와 새 계획의 동시 점유, 단일 바인딩 한도 초과, 할당 중 취소를 넣는다. 호스트 또는 GPU 어느 한쪽이라도 초과하면 새 해 승인을 거절해야 한다.
- `block-plan.js`·`blocks.js`·`sparse.js`·`webgpu.js`에서 `estimatePeak(oldPlan,newPlan,limits)`가 단계별 살아 있는 고유 할당의 바이트 합 중 최댓값을 호스트·GPU별로 반환하게 한다. D3Q19 두 f32 분포만으로 활성 셀당 152바이트가 필요하다. 고스트·링크·표본·가중치·표시·복사·정렬 공간과 아직 반환하지 않은 풀도 더한다.
- 희소 주소표와 작업 단위별 임시 공간을 사용한다. 양쪽 각각 768 MiB와 실제 버퍼·바인딩 한도를 적용한다. 선택 타일을 줄여도 필수 벽과 전이층을 담을 수 없으면 기존 해상도를 표시한다. Chrome에서 할당 실패·연속 취소·재실행 후 사용량과 세대를 확인한다.

## P70 실제 벽면 256셀과 512셀의 국소 정련

- [ ] `test/flow-nested.test.js`·`test/flow-amr-transfer.test.js`에서 후류만 512셀인 계획, 벽의 이중 소유와 누락, 계면에서 균일 흐름이 변하는 경우를 검출한다.
- `tile-study.js`·`adaptive.js`·`coupling.js`·`flow.worker.js`에서 예비 64→128셀의 부품별 `Σ Aᵢ abs(ΔCpᵢ)`와 국소 최대 편차, 결측·곡률·교점 대체를 따로 순위화한다. 공통 경계가 있는 타일은 P68 복원 범위와 전이층까지 묶어 P69의 예산으로 검사한다.
- `{sampleId,ownerLevel,localD,partId,planEpoch}`로 가장 세밀한 유효 소유자를 하나만 지정한다. 인접 레벨 비 2:1에서 세밀한 두 스텝과 거친 한 스텝을 동기화하고 질량·운동량 유량의 차이를 보정한다. 소유 면적을 레벨별로 표시한다.
- 균일장·전단·와류와 0·0.25·0.5셀 이동에서 계면 수지, 하중 중복, 벽면 오차를 대조한다. 256셀의 소유권·수지·면적·하중 검사가 통과한 부품만 512셀을 시도한다. 미달 시 직전 배치로 돌아가고 거절된 계획은 별도 보관한다.

## P71 LBM 활성 셀과 경계 전송 및 제출 비용

- [ ] `test/flow-timing.test.js`·`test/flow-wall-timing.test.js`에 다른 Worker, 실행 조건 불일치, 누락 반복, 후보와 기준의 시간 범위 겹침을 넣어 자동 채택을 차단한다.
- `shader.js`·`webgpu.js`·`reduce.js`에서 활성 셀 목록, 블록 배치, 계면 전송, 보상 합산, 간접 제출을 각각 분리한다. 실제 활성 수 N과 작업 그룹 폭 W로 `ceil(N/W)`개를 제출하고 끝 범위를 보호한다. 위치·벽 압력·힘·잔차는 f32 이상을 유지하고 독립 CPU 계산과 대조한다.
- `scripts/flow-timing.js`와 `scripts/benchmark-flow.mjs`에서 준비부터 2,128스텝, 벽면 복원, 전송 완료까지의 경과 시간을 잰다. GPU 타임스탬프 미지원은 결측으로 두고, 겹쳐 실행된 구간의 시간을 더해 총시간으로 쓰지 않는다.
- 같은 장치·조건·감사 강도에서 예열 한 쌍 후 순서를 교대한 다섯 쌍을 비교한다. 모든 쌍의 수치 동등성과 `max(후보 시간) < min(기준 시간)`을 요구한다. P72 정책 증거가 없으면 기본 경로를 유지한다.

## P72 자동차와 비행기의 전체 정책 및 격자 검증

자동차 45°의 TRT·이동 분포 64→128셀 화면 시험은 공통 면적 98.84%, MAE 0.043961, Cl 0.02614→0.02836이었다. BGK 단기 시험에서 B·D의 이동 타일은 0개였다. 두 결과를 정식 행렬과 분리한다.

- [ ] `test/flow-wall-series.test.js`·`test/roadmap-report.test.js`에 143행, 중복 표본, 부품 면적 미달, 정책 미적용을 넣는다. 전체 평균만 통과하거나 변경 0건을 개선으로 간주하면 실패다.
- `wall-series.js`·`scripts/flow-policy-record.js`·`scripts/check-roadmap.mjs`·`src/wall-panel.js`에서 [P31 정책](walls-31-36.md#p31-네-정책을-같은-표본에서-비교)을 유지한다. 전체 부품, Re 30, BGK, 격자 유입 속도 0.065, 바깥 16셀 2,128스텝으로 자동차·비행기 × 45°·270° × A·B·C·D × 64·128·256셀 × 3회 = 144행을 요구한다. P68 방향별 반경과 P70 선택 정련은 별도 계열이다.
- 형상·풍향별 36행에서 동일한 ID·부품·면·좌표·면적의 교집합과 격자 쌍별 교집합을 모두 저장한다. 전체 면적 95%, 부품별 90% 미만이면 비교 불가다. `MAE=Σ Aᵢ abs(ΔCpᵢ)/Σ Aᵢ`의 중간 목표는 0.02, 최종 기준은 0.01이다. 하중은 `abs(ΔCd) ≤ max(0.001,0.01 abs(Cd세밀))`, `abs(ΔCl) ≤ 0.0005`를 모두 요구한다.
- 128→256셀 반복 최댓값이 64→128셀 반복 최솟값보다 작은지 확인한다. B·D에 동일한 예비 배치를 적용하고 변경 타일 수와 확장 표본 수를 대조한다. Chrome 부품 지도와 표, JSON, 재판정의 표본과 판정이 같아야 한다. 누락된 정책은 미확정으로 유지하고 실험값과의 비교는 P77에서 따로 한다.

## 재현과 후속 시험

다음은 현재 지원하는 명령이다. 저장소 루트에서 Chrome과 Node가 읽을 수 있는 `playwright-core`를 사용한다. 첫 두 명령은 단일 격자 재현용이다. 전체 등급은 두 방법 모두 격자 제한 없이 실행한다. 벽면 명령은 `npm run build` 후 실행한다. 원자료에는 새 파일 이름을 쓴다. 미달이나 비교 불가 시 엄격 검사는 실패할 수 있다.

```sh
node scripts/check-engineering.mjs --run --profile=precision --depth=20 --axis=base --strict
node scripts/check-engineering.mjs --run --profile=precision --depth=20 --axis=probeRule --strict
node scripts/check-engineering.mjs --run --profile=both --axis=base --strict
node scripts/check-engineering.mjs --run --profile=both --axis=probeRule --strict
npm run build
node scripts/check-wall-browser.mjs
node scripts/benchmark-flow.mjs --series --support=directional --strict
node scripts/benchmark-flow.mjs --series --owned --shift=0.25 --strict
node scripts/benchmark-flow.mjs --policies --raw=wall72.jsonl --strict
node scripts/benchmark-flow.mjs --policies --replay=wall72.jsonl --strict
node scripts/benchmark-flow.mjs indirect --wall --proof=wall72.jsonl --strict
```

P68~P70 구현 후에는 `--series --owned --512 --support=directional` 조합을 별도 검사한다. 현재의 8셀 제한을 우회하거나 이전 격자에서 얻은 값을 채우지 않는다. 각 순위의 검증 결과에는 실제 적용 조건, 실행 버전, 표본 수, 제외 사유, 수치 및 성능 판정을 구분해 남긴다.
