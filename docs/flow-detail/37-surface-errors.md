# 37단계. 공통 표본과 Cp 오차 지도

[전체 계획](README.md#36단계부터-55단계까지의-설계) · [36단계](36-boundary-id.md) · [38단계](38-wall-links.md) · [알고리즘](../simulation-algorithms.md#설비-주변-유동의-벽면-오차와-국소-세분화) · [개발 계약](../simulation-design.md#16-설비-주변-유동의-벽면-정확도와-webgpu-성능)

**설계 목표.** 압력 차이가 큰 위치와 전체 오차에 많이 기여하는 부품을 구별한다.

**[현재 구현과 검증 범위](results-36-55.md).** 표본 ID·면·법선·면적을 대조하고 면적 가중 MAE, 편향, P95와 기여율을 계산한다. `src/wall-panel.js`에서 부품과 부호·절대 차이 지도를 바꿀 수 있다.

관련 회귀 시험은 `test/flow-research.test.js`에서 확인한다.

## 계산과 구현 경계

대상은 `src/simulation/flow/surface-samples.js`, `src/simulation/flow/surface-study.js`, `src/simulation/flow/flow.worker.js`, `scripts/compare-parts.js`, `src/main.js`다.

표본 버전·형상·부품·면·면 위 좌표를 고정해 동일 ID를 접합한다. 중복 ID는 거절한다. 한쪽이 무효여도 노출 면적과 양쪽 사유는 보존한다. `pairWallSamples(coarse, fine)`에서 두 Cp, 두 차수, 유효 마스크, 각 격자의 대체 여부, 국소 d, 면적과 부호 차이를 기록한다.

기존 `p95`를 재사용한다. 절대 차이가 작은 표본부터 면적을 누적해 전체 공통 유효 면적의 95%에 처음 도달한 표본의 절대 차이다. 차이 지도는 공통 표본의 부호와 절댓값을 전환하고 결측에는 별도 색과 사유를 준다. 화면 보간값은 집계에 쓰지 않는다.

## 원래 인수 시나리오

- `test/flow-surface.test.js`에 다음 사례를 추가하고 `node --test test/flow-surface.test.js`로 변경 전 실패를 확인한다. 면적 1·3, 세밀값에서 거친값을 뺀 차이 +0.04·−0.02인 두 표본을 순서를 바꿔 입력한다. 인덱스 접합이나 단순 평균으로는 기준 집계가 나오지 않는다.
- 위 범위에서 구현하고 같은 시험을 다시 실행한다. MAE 0.025, 편향 −0.005, 면적 P95 0.04, 기여율 40%·60%를 재현한다. 불안정한 실행은 작은 차이에도 통과하지 않는다.
- [공통 인수 절차](../simulation-design.md#165-검증과-산출물)에 따라 Chrome에서 확인한다. 자동차 45° 스포일러 윗판의 기존 정점 결측과 벽면 표본 276쌍을 구분한다. 270°에서 car2·car3 부족 사유가 지도와 저장 자료에 모두 남는다.
