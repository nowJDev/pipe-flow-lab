# 43단계. TRT와 MRT의 국소 격자 전달

[전체 계획](README.md#36단계부터-55단계까지의-설계) · [42단계](42-shifted-amr.md) · [44단계](44-interface-balance.md) · [알고리즘](../simulation-algorithms.md#설비-주변-유동의-벽면-오차와-국소-세분화) · [개발 계약](../simulation-design.md#16-설비-주변-유동의-벽면-정확도와-webgpu-성능)

**설계 목표.** 충돌식 변화와 격자 경계 오차를 독립적으로 측정한다.

**[현재 구현과 검증 범위](results-36-55.md).** 국소 BGK·TRT는 기본 및 이동 분포를, MRT는 기본 분포를 지원한다. `scripts/check-exchange.js`로 충돌식별 교환을 점검한다.

관련 회귀 시험은 `test/flow-amr-transfer.test.js`에서 확인한다.

## 계산과 구현 경계

대상은 `src/simulation/flow/conditions.js`, `src/simulation/flow/moments.js`, `src/simulation/flow/shader.js`, `src/simulation/flow/coupling.js`, `src/simulation/flow/multigrid.js`다.

[TRT](11-trt.md)는 반대 방향의 짝·홀 성분을, [MRT](12-mrt.md)는 자료에 명시한 D3Q19 모멘트 기저를 사용한다. 밀도·운동량은 직접 전달한다. 점성 모드는 각 레벨의 Re와 Ulat로 정하고 TRT의 짝·홀 이완시간은 (τ₊−1/2)(τ₋−1/2)=Λ를 만족시킨다.

BGK → TRT 3/16 → TRT 1/4 → MRT 순으로 동일 배치를 비교한다. 응력 모드는 충돌 전후 시점을 맞춘 뒤 모드별 이완시간으로 42단계 배율의 적용 가능성을 시험한다. 완전 이완 모드나 비유체 모드에는 역수를 임의로 적용하지 않는다. 충돌 전 모멘트 보관 또는 미지원 중 하나를 명시한다. raw 경로 검증 뒤 shifted를 별도 시험한다.

## 원래 인수 시나리오

- `test/flow-d3-moments.test.js`에 다음 사례를 추가하고 `node --test test/flow-d3-moments.test.js`로 변경 전 실패를 확인한다. 한 비평형 모드만 가진 분포를 부모와 자식 사이로 왕복한다. 전체 모드에 BGK 배율 하나를 적용하면 서로 다른 이완율이 보존되지 않는다.
- 위 범위에서 구현하고 같은 시험을 다시 실행한다. 단일 이완율로 축소한 경우 BGK와 일치하고 보존 모드가 바뀌지 않는다. 검증하지 않은 shifted+MRT 및 D2Q9 MRT는 계속 거절한다.
- [공통 인수 절차](../simulation-design.md#165-검증과-산출물)에 따라 Chrome에서 확인한다. 평판 전단과 이동 와류에서 위상·감쇠·반사량을 기록한다. 한 풍향에서 맞춘 이완율을 다른 풍향에서 다시 조정하지 않는다.
