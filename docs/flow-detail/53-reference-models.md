# 53단계. 공개 자동차 형상과 익형 검증

[전체 계획](README.md#36단계부터-55단계까지의-설계) · [52단계](52-wall-series.md) · [54단계](54-device-policy.md) · [알고리즘](../simulation-algorithms.md#설비-주변-유동의-벽면-오차와-국소-세분화) · [개발 계약](../simulation-design.md#16-설비-주변-유동의-벽면-정확도와-webgpu-성능)

**설계 목표.** 독립 기준이 있는 형상을 추가하고 재현 가능한 조건에서만 측정과 비교한다.

**[현재 구현과 검증 범위](results-36-55.md).** 직접 생성한 Ahmed 25°와 NACA 0012의 형상 검사를 추가했다. `src/simulation/flow/reference-cases.js`에 출처와 미지원 조건을 기록했다. 실험 일치 판정은 보류한다.

관련 회귀 시험은 `test/flow-reference-cases.test.js`에서 확인한다.

## 계산과 구현 경계

대상은 `src/simulation/flow/benchmarks.js`, `src/simulation/flow/models.js`, `src/simulation/flow/conditions.js`, `src/simulation/flow/validation.js`, `scripts/validate-flow.js`다.

첫 후보는 Ahmed body 한 경사각과 NACA 0012 한 단면이다. 각 사례는 단일 원전의 형상 치수·경사각 또는 뒷전 정의·좌표 축·기준 길이와 면적·Re·마하수·유입 분포·벽과 지면·지지대·받음각·측정점과 불확실성을 한 버전으로 고정한다. 출처 URL, 판본, 표·그림 번호, 단위, 재배포 조건을 등록한다. 허용된 치수나 식으로 직접 형상을 만들고 허가가 불분명한 파일은 배포하지 않는다.

차체는 Cd와 표면 탐침을, 익형은 x/c별 상·하면 Cp와 단면 Cl을 같은 좌표와 동압으로 환산한다. 기준의 양력 방향·부호와 단면/유한 날개 구분을 검사한다. 먼저 치수·대칭·면적과 탐침 위치를 확인한다. 비교 허용폭은 실험 불확실성과 계산 오차 예산을 근거로 실행 전에 정한다.

## 원래 인수 시나리오

- `test/benchmark-domain.test.js`에 다음 사례를 추가하고 `node --test test/benchmark-domain.test.js`로 변경 전 실패를 확인한다. 임의 자동차를 기준 차체로 표시하거나 받음각과 수평 풍향을 바꿔 넣은 사례, Re 또는 기준 면적이 다른 자료를 거절한다.
- 위 범위에서 구현하고 같은 시험을 다시 실행한다. 형상만 검증한 경우와 물리 비교를 분리한다. 기준 조건·권리·불확실성 정보가 부족하거나 필요한 난류·천이 조건을 지원하지 못하면 사유와 함께 물리 비교를 보류한다.
- [공통 인수 절차](../simulation-design.md#165-검증과-산출물)에 따라 Chrome에서 확인한다. 독립 검증 화면에서 형상과 좌표, 기준 데이터의 출처, 요청 조건과 실제 적용 조건을 확인한다. 기존 일반 모델 7종의 기본 선택은 유지한다.
