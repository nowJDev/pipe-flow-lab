# 42단계. 국소 D3Q19 이동 분포

[전체 계획](README.md#36단계부터-55단계까지의-설계) · [41단계](41-qr-quality.md) · [43단계](43-collision-transfer.md) · [알고리즘](../simulation-algorithms.md#설비-주변-유동의-벽면-오차와-국소-세분화) · [개발 계약](../simulation-design.md#16-설비-주변-유동의-벽면-정확도와-webgpu-성능)

**설계 목표.** 균일 격자에서 검증한 작은 밀도 변화량을 격자 교환과 벽면 복원까지 유지한다.

**[현재 구현과 검증 범위](results-36-55.md).** 이동 분포의 밀도 편차를 격자 교환과 벽면 복원에 사용한다. [전달 시험](transfer-42-44.json)에 균일장·전단·와류 대조를 담았다.

관련 회귀 시험은 `test/flow-amr-transfer.test.js`에서 확인한다.

## 계산과 구현 경계

대상은 `src/simulation/flow/adaptive.js`, `src/simulation/flow/conditions.js`, `src/simulation/flow/multigrid.js`, `src/simulation/flow/coupling.js`, `src/simulation/flow/shader.js`, `src/simulation/flow/sample.js`, `src/simulation/flow/surface-study.js`다.

연구 요청에서만 BGK와 선형 BFL부터 허용한다. gᵢ=fᵢ−wᵢ, δρ=Σgᵢ, ρu=Σcᵢgᵢ를 쓴다. 평형의 정지항을 대수적으로 빼고 교환에도 g−gᵉᑫ를 사용한다. 압력 복원까지 δρ를 유지하고 하중은 [25단계](25-force.md)의 정지항 분리를 대조한다.

기존 충돌 후 BGK 비평형의 부모→자식 배율은 R=(τ₂d−1)/[2(τd−1)]이며 역방향은 1/R이다. τd=0.5+3Ulat d/Re다. Re 30, Ulat 0.065의 64→128에서 R≈−1.97619이며 절댓값으로 바꾸지 않는다. 양쪽의 |τ−1|≤0.01 또는 비유한 배율은 이 경로에서 거부한다. 셰이더 캐시 키에 분포·충돌·전달 방식을 포함한다.

## 원래 인수 시나리오

- `test/shifted-flow.test.js`에 다음 사례를 추가하고 `node --test test/shifted-flow.test.js`로 변경 전 실패를 확인한다. 같은 정지장·균일장·작은 밀도 펄스를 raw와 shifted로 만들고 부모 한 스텝과 자식 두 스텝 뒤 압력·운동량을 비교한다. 현행 국소 shifted 거절도 호환 시험으로 고정한다.
- 위 범위에서 구현하고 같은 시험을 다시 실행한다. 균일 정지장은 g=0을 유지한다. 같은 BGK의 FP64 참조와 교환 전후 밀도·운동량·Cp를 대조하고 특이점과 혼합 표현을 거절한다.
- [공통 인수 절차](../simulation-design.md#165-검증과-산출물)에 따라 Chrome에서 확인한다. 동일 타일에서 raw→shifted→raw를 실행해 캐시 오염과 시각 불일치를 검사하고 벽면 MAE 및 하중 편향을 비교한다.
