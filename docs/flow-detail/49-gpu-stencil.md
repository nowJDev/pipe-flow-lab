# 49단계. WebGPU 이웃 검색과 복원 가중치

[전체 계획](README.md#36단계부터-55단계까지의-설계) · [48단계](48-error-amr.md) · [50단계](50-async-surface.md) · [알고리즘](../simulation-algorithms.md#설비-주변-유동의-벽면-오차와-국소-세분화) · [개발 계약](../simulation-design.md#16-설비-주변-유동의-벽면-정확도와-webgpu-성능)

**설계 목표.** 반복되는 표면 기하 계산을 줄이면서 CPU 기준의 유효 표본을 유지한다.

**[현재 구현과 검증 범위](results-36-55.md).** 셀 후보는 32비트 마스크를 사용한다. CPU 전수 탐색과 독립 대조하고 `src/simulation/flow/wall-qr.js`에서 조건을 만족한 2차 행에 GPU QR을 적용한다. 거절한 행에는 CPU 가중치를 쓴다.

관련 회귀 시험은 `test/flow-wall-qr.test.js`에서 확인한다.

## 계산과 구현 경계

대상은 `src/simulation/flow/wall-pressure.js`, `src/simulation/flow/wall-pressure-gpu.js`, `src/simulation/flow/surface-study.js`, `src/simulation/flow/sparse.js`다.

GPU에서 셀 후보 수를 세고 누적합으로 행 오프셋을 만든 뒤 주소를 정렬해 채운다. 개수 및 주소 범위를 검증한 후 가시성과 소유권을 적용한다. 첫 버전은 GPU 후보와 CPU FP64 피벗 QR을 조합한다. 다음 후보는 조건이 검증된 행만 GPU QR로 풀고 불안정한 행은 CPU로 보낸다. 정규방정식으로 임의 변경하지 않는다.

행 오프셋·셀 주소·가중치를 묶어 유지한다. 캐시 키에 형상·부품·표본 버전·좌표계·격자 원점과 폭·소유 마스크·packed 주소·planEpoch·반경·차수·장치 세대를 넣는다. 밀도만 바뀌면 가중치만 재사용한다. 메모리 초과 시 표본 순서대로 분할한다. 단발 최종장과 재사용 실행의 비용을 나눈다.

## 원래 인수 시나리오

- `test/flow-wall-pressure.test.js`에 다음 사례를 추가하고 `node --test test/flow-wall-pressure.test.js`로 변경 전 실패를 확인한다. 표본 1,023·1,024·1,025개와 빈 행, 잘린 마지막 블록을 만든다. 타일 주소만 재배치해도 과거 가중치가 무효화되는지 검사한다.
- 위 범위에서 구현하고 같은 시험을 다시 실행한다. CPU 완전 탐색과 이웃 주소·마스크·차수가 일치하고 동일 입력 최대 Cp 차이 ≤10⁻⁴다. 초과하면 원인과 최대 차이를 보존하고 검증 후보를 탈락시킨다.
- [공통 인수 절차](../simulation-design.md#165-검증과-산출물)에 따라 Chrome에서 확인한다. 첫 실행과 동일 격자 재실행의 후보 검색·QR·전송·가중합 시간을 구분한다. 풍향 변경 시 이전 주소 재사용을 검사한다.
