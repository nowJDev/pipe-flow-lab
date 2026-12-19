# 36단계. 벽면 대체율과 부품 식별자

[전체 계획](README.md#36단계부터-55단계까지의-설계) · [35단계](35-dashboard.md) · [37단계](37-surface-errors.md) · [알고리즘](../simulation-algorithms.md#설비-주변-유동의-벽면-오차와-국소-세분화) · [개발 계약](../simulation-design.md#16-설비-주변-유동의-벽면-정확도와-webgpu-성능)

**설계 목표.** 세분화가 실제로 반사를 단순화한 지점에 반응하는지 확인한다.

**[현재 구현과 검증 범위](results-36-55.md).** 그룹 통계를 유지하며 개별 부품 ID와 대체 사유를 분리했다. `localFallback`은 복원 셀에서 같은 부품의 고유 링크만 센다.

관련 회귀 시험은 `test/flow-research.test.js`에서 확인한다.

## 계산과 구현 경계

대상은 `src/simulation/flow/mesh-boundary.js`, `src/simulation/flow/adaptive.js`다.

기존 `fallbackByPart[part.group ?? part.id]`는 그룹 통계로 남긴다. 같은 링크 순회에서 `hitsById`와 같은 키로 `fallbackById`를 누적한다. 활성 소유 링크만 세며 flags의 비트 2와 집계값을 대조한다. 이름의 숫자를 잘라 그룹을 추론하지 않는다.

`localFallback(sample, links)`는 해당 표본 복원에 쓰인 셀과 맞닿는 동일 부품의 고유 링크를 모은다. 분모는 그중 전체 벽 링크, 분자는 단순 반사 링크다. 링크가 없으면 비율은 null이며 부품 교점 누락과 국소 이웃 부족을 구분한다. 기존 필수 타일은 유지하고 이 비율을 선택 타일 점수에 넘긴다.

## 원래 인수 시나리오

- `test/flow-pressure-refinement.test.js`에 다음 사례를 추가하고 `node --test test/flow-pressure-refinement.test.js`로 변경 전 실패를 확인한다. 같은 car 그룹의 car0·car2에 각각 10개·4개의 벽 링크를 주고 car2에서만 2개를 대체한다. 현재 그룹 키로 저장하고 개별 ID로 읽으면 car2의 우선순위가 사라진다.
- 위 범위에서 구현하고 같은 시험을 다시 실행한다. 그룹은 2/14, car0는 0/10, car2는 2/4다. 중복 이웃·링크 순열에 불변이고 빈 목록이 0% 성공으로 처리되지 않는다.
- [공통 인수 절차](../simulation-design.md#165-검증과-산출물)에 따라 Chrome에서 확인한다. 자동차 45°의 부품별 합과 그룹 합을 맞추고 바퀴 하나를 제외한 재실행에서 이전 카운터가 남지 않는지 확인한다.
