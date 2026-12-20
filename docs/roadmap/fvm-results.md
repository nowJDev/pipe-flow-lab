# P37·P38 유한체적 해석 및 독립 실험 비교

[승인 설계](engineering-37-40.md) · [실행 원자료](../flow-detail/fvm-37.json) · [실행기](../../scripts/check-fvm.mjs)

**저속 기초 시험 7건에서 CPU와 혼합 WebGPU 수치 판정이 모두 통과했다. 높은 Re의 채널은 미수렴이다. Ahmed 25°와 NACA 0012의 독립 실험 판정은 비교 불가다.** 이 연구 경로는 기존 화면의 LBM 지원 영역과 분리했다.

## 재현

저장소 루트에서 실행한다. GPU 시험에는 Chrome과 Node에서 불러올 수 있는 `playwright-core`가 필요하다. 매 실행마다 새 ID를 부여한다.

```sh
node --test test/conditions.test.js test/flow-channel.test.js test/flow-fvm.test.js test/flow-reference-cases.test.js
node scripts/check-fvm.mjs --out=fvm-cpu.json
node scripts/check-fvm.mjs --gpu --retau --strict --out=fvm-run.json
node scripts/check-engineering.mjs --experiment=experiment.json --strict
```

2026-12-20 Chrome 159.0.8154.112, NVIDIA Ampere에서 실행한 `P37-af4ed7b8-7421-4bd0-9074-93a014f791db`의 결과다. 대상 자동 시험은 24건 통과했다. 위 세 번째 명령은 미수렴과 외부 격자 누락으로 종료 코드 1을 반환했다. 마지막 명령은 사용 권한과 출처를 확인한 로컬 실험 파일이 있을 때 사용한다. 저장소에는 독립 실험값이 없다.

## P37 수치 검증

직교 유한체적 격자에서 정상 SIMPLE, Rhie–Chow 면 보간, 1차 상류 대류, 두 점 확산, [Menter 1994 SSTm](https://tmbwg.github.io/turbmodels/sst.html)을 적용했다. 운동량에서 등방성 난류 응력 항을 생략하고 k 식의 생성량을 20β*ωk로 제한한다. 벽에서는 k=0, ω=60ν/(0.075d²)다. d는 첫 셀 중심에서 벽까지의 거리다. 기존 채널과 3차원 해석은 같은 계수 함수를 쓴다.

CPU는 배정밀도로 전체 반복을 수행한다. 혼합 경로에서는 전용 Worker의 WebGPU가 면별 예측 유량, 셀별 수지, 압력 보정식의 가중 Jacobi 64회와 연속 잔차 제곱합의 그룹 축약을 단정밀도로 수행한다. CPU는 운동량, SST 수송, 보정 적용, 그룹 합산과 하중 적분을 담당한다. GPU 한도 초과와 미지원은 비교 불가로 남긴다. 다중격자 가속은 사용하지 않았다.

`SIMPLE-SSTm-1`은 운동량 벡터·연속식·활성 난류 식 각각의 L₂ 잔차가 첫 비영 잔차의 10⁻⁵ 이하이며, 유출입 불균형이 유입의 0.05% 이하이고 Cd·Cl 범위가 각각 0.0005 이하인 상태를 연속 10회 요구한다. 처음부터 0인 잔차는 절댓값 0을 확인한다. SSTm에는 모든 벽 첫 셀의 0 < y⁺ ≤ 1 조건도 적용한다. 정지 폐영역은 별도 보존 시험으로 한정한다. 미수렴 하중에는 `provisional: true`를 붙인다.

| 시험 | 셀 수 x×y×z | CPU / GPU 반복 | CPU 최대 y⁺ | CPU 평균 유속(m/s) | 판정 |
| --- | --- | ---: | ---: | ---: | --- |
| 층류 압력 구동 | 4×4×2 | 70 / 70 | 0.9682 | 0.112500 | 통과 |
| 층류 압력 구동 | 4×8×2 | 92 / 92 | 0.4841 | 0.103123 | 통과 |
| SSTm 평판 | 4×8×2 | 62 / 62 | 0.6012 | 0.099348 | 통과 |
| SSTm 평판 | 4×12×2 | 95 / 95 | 0.4213 | 0.099437 | 통과 |
| SSTm 평판과 양쪽 측벽 | 4×6×6 | 48 / 48 | 0.7965 | 0.098389 | 통과 |
| SSTm 압력 구동 | 4×4×2 | 71 / 71 | 0.9682 | 0.112497 | 통과 |
| SSTm 압력 구동 | 4×8×2 | 93 / 93 | 0.4841 | 0.103121 | 통과 |
| Reτ=180 기준 압력 구동 | 2×192×2 | 128 / 128 | 0.8265 | 4.014599 | 미수렴 |

- 앞 7건은 1 m 정육면체, 기준 속도 0.1 m/s, 밀도 1 kg/m³, ν=0.01 m²/s, 기준 Re=10에서 계산의 일관성을 검사한다. 측벽을 둔 시험에서 세 방향 최대 절대 속도가 각각 0.16379, 0.02287, 0.01824 m/s였다. 이 저속 결과로 실제 난류 예측 정확도를 확정할 수 없다.
- 층류 채널의 해석 평균 속도 0.1 m/s에 대한 오차는 y 방향 세분화로 약 4배 감소했다. 단위 정육면체의 세 축 사인 곱 제조해에 대한 스칼라 Poisson RMS 오차는 4³, 8³, 16³에서 각각 0.018749, 0.004579, 0.001138이다. 전체 비선형 RANS의 공간 수렴 차수는 미확정이다.
- 통과한 7건에서 CPU 최대 절댓값으로 정규화한 면 질량유량·벽 전단·y⁺의 최대 차는 각각 1.187×10⁻⁷, 1.029×10⁻⁷, 5.144×10⁻⁸이다. Cd·Cl의 최대 절대차는 1.445×10⁻⁷이다. 두 경로 모두 수렴하고 각 차가 10⁻⁴ 이하여야 통과한다.
- `--retau`는 1차원 Reτ=180 채널의 압력 구배와 평균 유속을 각각 구동 조건과 기준량에 사용한다. 3차원 영역은 0.01×0.02×0.01 m다. 128회에서 CPU와 혼합 경로의 연속 상대 잔차가 0.116748과 0.116752였다. CPU 운동량·k 상대 잔차도 각각 0.006811, 0.039202다. 실제 발달 유동 및 격자 독립성 판정은 보류한다.

### 외부 체적 격자

`--mesh=mesh.json`은 `{caseId,conditions,mesh}`를 읽는다. `mesh`는 `geometryId, meshId, unit, vertices, cells, faces, patches`를 갖는다. `unit`은 `m`, 정점은 세 숫자의 배열, 셀은 `{center,V}`이다. 면의 `vertices`는 소유 셀 밖을 향하는 정점 번호 열이며, `owner`와 `neighbour` 또는 `owner`와 `boundary`를 지정한다. 번호는 0부터 시작한다. `patches`는 경계명별 `{type,load}` 객체다. 허용 종류는 `inlet, outlet, wall, slip`이며 하중 표면만 `load: true`로 둔다.

볼록 평면을 가진 직교 격자와 축에 평행한 대칭 경계만 지원한다. 메모리 추정치, 방향, 면 중복, 연결성, 면 벡터 합과 체적을 검사한다. Ahmed에는 `body` 하중 벽, `ground`, `post1`~`post4`가 필요하다. 지지대는 x 증가 순서에서 음의 z가 먼저다. 익형에는 단위 폭 `airfoil` 하중 벽이 필요하다. 경계 외곽 치수 검사는 실제 곡면 형상과 원방 격자의 독립 검증을 대체할 수 없다. 비직교 격자, 이동 지면, 회전, 천이, 압축성 요구와 Mach 0.3 이상은 지원하지 않는다.

## P38 독립 실험 판정

[합성 시험](../../test/flow-reference-cases.test.js)은 허용폭 경계, 불확실성 누락, 중복 탐침, 보정 자료 재사용과 격자 변화량 초과를 검사한다. 실제 독립 실험과 형상별 격자 계열이 없어 표준 사례와 예제 자동차·비행기에 실험 합격을 부여하지 않았다.

입력은 `{caseId,experiment,solution}`이다. 두 객체에 `geometryId, geometryVersion, axes, conditions, values`가 필요하다. 형상 버전과 축은 `checkReference`의 `reference.edition`과 `reference.axes`에 맞춘다. SI 조건은 `densityKgM3`, `muPaS` 또는 `nuM2S`, `speedMs, lengthM, areaM2, pressurePa, turbulenceIntensity, turbulenceLengthM, yawDeg, groundMs, wheelRadS, wall, transition`이다. 정지 조건은 속도와 회전수가 0이며 `resolved` 및 `fully-turbulent`를 사용한다. Re를 함께 제공하면 물성으로 환산한 값과 일치해야 한다.

- 실험에 `source, edition, dataset, calibration, split, redistribution, openedAt`을 넣는다. `split`은 `validation`, 재배포 구분은 `local-only` 또는 `permitted`다. `registration.frozenAt`은 `openedAt`보다 이른 시각이어야 한다. `registration.samples`에서 표본별 `id, point, unit, tolerance, budget`을 고정하고 실험값에 `value, uncertainty`를 추가한다. 프로그램은 제공된 기록의 일관성을 검사한다. 출처, 실제 열람 시점과 사용 권한은 원문으로 별도 확인해야 한다.
- 해석에 `numericalStatus, yPlus, meshId, gridChange, coarse`를 넣는다. `coarse`에는 다른 `meshId`와 같은 위치의 `values`가 필요하다. 각 격자 계수에는 `id, point, unit, value`를 둔다. 단위는 문자열 `1`이다. 하중계수에는 위치를 생략한다.
- Ahmed는 40 m/s, 길이 1.044 m, 기준 면적 0.389×0.288 m²에서 Cd와 받음각 0°와 차체 외피 위의 3차원 Cp 위치를 대조한다. 지지대의 압력 탐침은 지원하지 않는다. TMR 단면은 `alphaDeg=0, mach=0.15, reD=6000000, farfieldOverC=500`과 단위 폭 기준 면적, Cl 및 상·하면 Cp의 시위 정규화 좌표를 대조한다.
- 격자별 계수 차가 신고한 `gridChange`를 넘거나 이 값이 표본 예산을 초과하면 비교 불가다. 불확실성과 계산 예산의 합이 허용폭보다 큰 경우도 같다. 나머지는 `|계산−실험| + 불확실성 + 계산 예산 ≤ 허용폭`으로 판정한다.
