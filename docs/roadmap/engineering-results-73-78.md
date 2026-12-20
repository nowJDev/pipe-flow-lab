# P47 및 P73~P78 연구 경로 검증 기록

[급수 설계](supply-41-48.md) · [공학 설계](engineering-73-80.md) · [전체 계획](plan-41-80.md)

2026-12-20 로컬 개발 빌드의 수치 대조 기록이다. 다른 GPU 작업과 부하가 겹칠 수 있어 계산 속도의 우열은 판정하지 않았다. 저속 격자 시험과 대조 수치로 실물 공학 정확도를 판단할 수 없다.

| 순위 | 구현 및 관측 | 범위와 미달 |
| --- | --- | --- |
| P47 | 표면장력 0인 정지 유리컵에서 이웃 재구축, 점성·중력, 두 압력 보정과 위치 전진을 WebGPU로 수행한다. 50 mL, 5·4 mm, 0.5→0.25→0.5 ms의 CPU·혼합·상주 18행과 고립 입자 거절 1행이 통과했다. | 상주와 CPU의 최대 차는 위치 7.46×10⁻⁹ m 이하, 속도 1.89×10⁻⁵ m/s 이하, 무차원 밀도 1.02×10⁻⁶ 이하다. 입자 4,096개 이하, 이웃 96개 이하에서 스텝별 승인한다. 압력 초기값 재사용은 보류했다. 급수·이동 벽과 상한 초과는 승인 전으로 복원하여 CPU DFSPH로 계산한다. |
| P73 | 홀수 분할, 적분 잔차 제한, 선형 연장, 점·선 완화, 소규모 직접해를 포함한 V 주기를 구현했다. 선 완화로 저속 채널·평판 7건이 모두 수렴했다. | 개방 직교 격자에서 선택한다. 압력 기준 누락이나 정체는 사유를 기록하고 Jacobi로 돌아간다. |
| P74 | 대칭 초기장, 별도 주기 구동, 잔차 증가 시 완화 재시도 및 수렴 후 제한 2차 재구성을 추가했다. Reτ=180 개방 채널은 다중격자와 초기장 적용 후 128회에 보정 후 셀 질량 불균형 L₂가 7×10⁻²¹ kg/s 미만이다. | 보정 전 연속 상대 잔차 0.001985, 운동량 0.8592, k 0.009392, ω 0.003760으로 모두 10⁻⁵를 초과했다. 하중은 잠정값이다. |
| P75 | Chrome WebGPU에서 보상 합산 및 면 유량 보정까지 수행한 혼합 경로 7건, 완전 발달 평행 평판 층류 상주 경로 2건이 CPU와 허용차 10⁻⁴ 안에서 일치했다. | 상주 경로는 선형 압력 조건으로 축방향 대류가 상쇄되는 균일 채널 전용이다. 3차원 일반 SST는 CPU가 운동량·난류를 담당하고 GPU가 압력을 보정한다. 장치 자체 시간은 미측정이다. |
| P76 | 외부 격자에서 면 방향, 비직교각, 치우침과 벽 거리를 검사한다. 기울어진 3개 격자의 선형장 최소제곱 기울기와 평행·수직 면적 분해를 확인했다. | 비직교각 60° 또는 상대 치우침 0.5 초과는 거절한다. 일반 비직교 격자의 오차 차수와 GPU 전용 기울기 복원은 미확정이다. |
| P77 | Ahmed 25°와 NACA 0012의 등록 표본, 격자 3개 이상, 수렴 이력 10회, y⁺, 실험·수치 오차 예산을 검사한다. 합성 자료와 물리 판정을 구분한다. | 독립 격자·실험·불확실성 원자료가 없어 두 형상 모두 물리 비교 불가다. 실제 지지대나 압축성 조건을 추정해 채우지 않는다. |
| P78 | 배관 메뉴의 **정상 관내 해석**은 입구 절대압·유량·온도·외기와 단열 여부를 입력받는다. 지점을 누르면 중심선 거리로 결과를 보간한다. 층류 해석해, 난류 Colebrook 식, 구간 분할과 열수지가 통과했다. Chrome에서 세 형상·무유량·탭 왕복·확산 복귀를 확인했다. | 일정 물성의 물을 가정한다. 무유량은 정수압만 표시하고 천이·역류는 보류한다. 꺾임·코일 보정 출처가 없으므로 직관 상당 압력과 마찰 손실만 제공하며 총손실은 미정이다. |

## 재현

```sh
node --test test/flow-fvm.test.js test/flow-reference-cases.test.js test/pipe-transport.test.js test/pipe-solver.test.js test/liquid-dfsph.test.js test/liquid-dfsph-resident.test.js
npm run build
node scripts/check-pipe-transport.mjs
node scripts/check-dfsph-resident.mjs
node scripts/check-fvm.mjs --mg --profile --retau
node scripts/check-fvm.mjs --gpu --gpu-correction
node scripts/check-fvm.mjs --gpu --gpu-correction --resident-channel
```

압력 다중격자는 `--mg`에 `--point`를 더해 점 완화와 대조한다. `--periodic`은 Reτ 채널의 주기 조건으로 별도 실행한다. `--adaptive`와 `--second-order`는 각기 독립적인 후보이며 2차 경로는 개방 직교 격자에서 1차 계산이 수렴한 후에만 시작한다. `--strict`는 수치 미달과 필수 실험 자료 누락을 실패로 처리한다.

기존 P38 형식에 `experiment.kind`를 `experiment` 또는 `synthetic`으로 명시한다. `scripts/check-engineering.mjs --experiment=<파일>`의 `series`는 셀 수가 증가하는 독립 격자별 해 배열이다. 각 해는 `meshId`, `cellCount`, `history`, `values`, `yPlus` 및 형상별 `supports` 또는 `compressibilityRequired`를 담는다. `scripts/check-fvm.mjs --mesh=<파일>`은 `caseId`, `conditions`, `meshes`, `experiment`와 익형의 `compressibilityRequired`를 받아 직접 계산하며, 등록된 면 중심과 다른 위치의 값을 대입하지 않는다. 외부 실험 파일은 사용 허가 범위를 확인해 로컬에 보관한다.
