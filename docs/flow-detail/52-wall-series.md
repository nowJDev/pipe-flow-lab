# 52단계. 자동차와 비행기의 다중 격자 대조

[전체 계획](README.md#36단계부터-55단계까지의-설계) · [51단계](51-dfg-retest.md) · [53단계](53-reference-models.md) · [알고리즘](../simulation-algorithms.md#설비-주변-유동의-벽면-오차와-국소-세분화) · [개발 계약](../simulation-design.md#16-설비-주변-유동의-벽면-정확도와-webgpu-성능)

**설계 목표.** 두 격자의 우연한 일치와 연속 세분화에서 유지되는 개선을 구분한다.

**[현재 구현과 검증 범위](results-36-55.md).** `src/simulation/flow/wall-series.js`에서 반복별 인접 쌍과 세 격자 전체의 공통 마스크를 분리한다. `node scripts/benchmark-flow.mjs --series`로 재실행한다.

관련 회귀 시험은 `test/flow-wall-series.test.js`에서 확인한다.

## 계산과 구현 경계

대상은 `src/simulation/flow/surface-study.js`, `src/simulation/flow/adaptive.js`, `src/simulation/flow/validation.js`, `src/simulation/flow/flow.worker.js`, `scripts/compare-parts.js`다.

자동차·비행기 각각 45°·270°의 모든 부품을 고정한다. 64→128→국소 256, 가능하면 128→국소 256→국소 512를 동일 바깥 시각에 비교한다. 각 수준의 결과를 세 번 독립 생성한다. 예비 해에서 배치 규칙을 동결하고 동일 비교군의 기존 영역과 표본을 유지한다. 레벨별 실제 소유 면적과 각 표본의 d 전이를 기록한다.

각 인접 쌍의 판정과 세 격자 공통 마스크의 추세를 분리한다. 실제 d가 증가한 영역과 그대로인 영역의 MAE도 병기한다. 공통 마스크에서 세 실행의 후속 차이 최댓값이 이전 차이 최솟값보다 작을 때만 감소로 표시한다. 다른 경우는 겹침 또는 증가로 기록한다. 국소 격자에 균일 2배 GCI를 적용하지 않는다.

## 원래 인수 시나리오

- `test/flow-series.test.js`에 다음 사례를 추가하고 `node --test test/flow-series.test.js`로 변경 전 실패를 확인한다. 64·128·256에서 서로 다른 표본이 빠진 자료와 128만 불안정한 자료를 입력한다. 서로 다른 두 마스크의 평균 차이로 개선을 선언할 수 없어야 한다.
- 위 범위에서 구현하고 같은 시험을 다시 실행한다. 양쪽 안정성, 전체 95%·부품별 90%와 벽면 MAE ≤0.01을 모두 요구한다. 최종 쌍의 목표와 첫 쌍의 실패, 추세, 하중 상태를 개별 보존한다.
- [공통 인수 절차](../simulation-design.md#165-검증과-산출물)에 따라 Chrome에서 확인한다. 브라우저와 비교 스크립트에서 같은 자료의 판정을 대조한다. 256 거절 시 기존 64→128 결과는 남기고 세 격자 연구는 비교 불가로 표시한다.
