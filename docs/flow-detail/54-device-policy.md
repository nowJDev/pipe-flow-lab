# 54단계. 장치별 자동 품질과 전체 성능 시험

[전체 계획](README.md#36단계부터-55단계까지의-설계) · [53단계](53-reference-models.md) · [55단계](55-quality-report.md) · [알고리즘](../simulation-algorithms.md#설비-주변-유동의-벽면-오차와-국소-세분화) · [개발 계약](../simulation-design.md#16-설비-주변-유동의-벽면-정확도와-webgpu-성능)

**설계 목표.** 벽면 해석 전체가 포함된 실행만으로 장치별 최적화 후보를 판단한다.

**[현재 구현과 검증 범위](results-36-55.md).** `node scripts/benchmark-flow.mjs indirect --wall`로 전체 실행을 비교한다. 실행이 누락되거나 벽면·하중 판정이 충족되지 않으면 기존 장치 정책을 유지한다.

관련 회귀 시험은 `test/flow-wall-timing.test.js`에서 확인한다.

## 계산과 구현 경계

대상은 `src/simulation/flow/policy.js`, `src/simulation/flow/adaptive.js`, `src/simulation/flow/flow.worker.js`, `scripts/benchmark-flow.mjs`, `scripts/flow-timing.js`다.

[34단계](34-performance.md)의 8조건에 surfaceMode=wall을 명시하고 기존 vertex 성적은 따로 보존한다. 동일 블록·물리 조건·수치 방식·전체 복원·표시 주기로 예열 한 쌍과 순서를 교차한 다섯 쌍을 실행한다. 전체 실행은 2,128 바깥 스텝이다. 준비·첫 화면·풀이·표면·종료·최대 바이트를 기록하고 첫 실행과 재사용을 나눈다.

동등한 쌍에서만 메모리 절감 후보는 최대 바이트 감소와 시간 중앙값 비 ≤1.05를 요구한다. 속도 개선은 후보 최대 시간 < 기준 최소 시간으로 판정한다. 품질 변경은 같은 오차 목표를 만족한 결과끼리 비용을 별도 비교한다. 자동 선택 키는 모델·풍향·부품·격자·표본·알고리즘 버전·장치 한도 등급이다. 미측정 조합은 기존 정책을 유지한다.

## 원래 인수 시나리오

- `test/flow-timing.test.js`에 다음 사례를 추가하고 `node --test test/flow-timing.test.js`로 변경 전 실패를 확인한다. 기존 정점 경로만 실행한 결과, 숨김이 섞인 쌍, 유효 마스크가 다른 쌍, 실행 하나가 빠진 경우가 벽면 자동 채택에서 제외되는지 검사한다.
- 위 범위에서 구현하고 같은 시험을 다시 실행한다. 예열 제외, 순서·인덱스·완주·동등성 검사를 통과한 다섯 쌍만 판정한다. 정확도 미달이나 장치 예산 초과가 빠른 시간으로 상쇄되지 않는다.
- [공통 인수 절차](../simulation-design.md#165-검증과-산출물)에 따라 Chrome에서 확인한다. 외장·내장 GPU와 CPU 전용 환경을 분리한다. 미지원·할당 거절·장치 손실을 주입하고 동일 조건의 실제 기기 측정과 구분한다.
