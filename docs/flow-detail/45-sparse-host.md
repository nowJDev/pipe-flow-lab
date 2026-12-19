# 45단계. CPU와 GPU의 희소 타일 주소

[전체 계획](README.md#36단계부터-55단계까지의-설계) · [44단계](44-interface-balance.md) · [46단계](46-local-256.md) · [알고리즘](../simulation-algorithms.md#설비-주변-유동의-벽면-오차와-국소-세분화) · [개발 계약](../simulation-design.md#16-설비-주변-유동의-벽면-정확도와-webgpu-성능)

**설계 목표.** 빈 직육면체 전체를 할당하기 전에 실제 활성 타일의 자원 비용을 산출한다.

**[현재 구현과 검증 범위](results-36-55.md).** `src/simulation/flow/tile-study.js`에서 타일 주소와 예산을 검사한다. GPU에는 압축된 슬롯을 사용한다. CPU에서 기하 전처리와 표시용 논리 배열을 일부 유지하므로 모든 호스트 비용이 활성 타일 수에만 비례하지는 않는다.

관련 회귀 시험은 `test/flow-nested.test.js`에서 확인한다.

## 계산과 구현 경계

대상은 `src/simulation/flow/blocks.js`, `src/simulation/flow/block-plan.js`, `src/simulation/flow/sparse.js`, `src/simulation/flow/coupling.js`, `src/simulation/flow/multigrid.js`, `src/simulation/flow/policy.js`다.

(level,ix,iy,iz) 키를 정렬해 연속 타일 번호를 준다. 내부 8³과 두 층 고스트, 덮임 비트, 인접 26방향, 부모·자식 표를 활성 타일 기준으로 만든다. 타일 내부 좌표로 packed 주소를 계산하고 부재 주소는 별도 센티널로 둔다. 전역 active·hidden 배열과 직육면체 map 및 교환 주소 중복을 순서대로 제거한다.

`estimatePlanBytes(plan, limits)`는 실제 자료형·정렬·ping-pong·스테이징·벽·표본·구축 중 임시 복사·세대 교체 중 중첩을 합산한다. 호스트와 GPU 각각 768MiB, 개별 버퍼와 바인딩 한도 중 먼저 걸린 항목을 보고한다. 안전 정수와 u32 주소 범위를 검사한 후 할당한다.

## 원래 인수 시나리오

- `test/flow-adaptive-sparse.test.js`에 다음 사례를 추가하고 `node --test test/flow-adaptive-sparse.test.js`로 변경 전 실패를 확인한다. 작은 타일 두 개를 멀리 떨어뜨린다. 최대 좌표가 증가해도 호스트 임시 배열의 길이가 두 타일 사이의 빈 부피에 비례하지 않아야 한다.
- 위 범위에서 구현하고 같은 시험을 다시 실행한다. 조밀 기준과 소유 마스크·대각 이동·교환 주소가 일치한다. 한도와 정확히 같은 경우, 1바이트 부족, 부분 할당 실패의 정리 경로를 검사한다.
- [공통 인수 절차](../simulation-design.md#165-검증과-산출물)에 따라 Chrome에서 확인한다. 자동차 128셀 같은 배치에서 준비 시간과 양쪽 최대 생존 바이트를 비교한다. 256셀 사전 검사 거절 시 실제 대형 할당이 없어야 한다.
