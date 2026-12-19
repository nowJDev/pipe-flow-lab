# 50단계. 버퍼 재사용과 비동기 결과 전송

[전체 계획](README.md#36단계부터-55단계까지의-설계) · [49단계](49-gpu-stencil.md) · [51단계](51-dfg-retest.md) · [알고리즘](../simulation-algorithms.md#설비-주변-유동의-벽면-오차와-국소-세분화) · [개발 계약](../simulation-design.md#16-설비-주변-유동의-벽면-정확도와-webgpu-성능)

**설계 목표.** 검증 표본을 보존하면서 반복 할당과 CPU 대기 시간을 줄인다.

**[현재 구현과 검증 범위](results-36-55.md).** 두 개의 읽기 슬롯과 배치별 재사용 버퍼를 사용한다. 64스레드 부분합을 CPU 전체 합과 대조하고 P95는 전체 표본으로 계산한다.

관련 회귀 시험은 `test/flow-research.test.js`에서 확인한다.

## 계산과 구현 경계

대상은 `src/simulation/flow/wall-pressure-gpu.js`, `src/simulation/flow/read-slots.js`, `src/simulation/flow/reduce.js`, `src/simulation/flow/multigrid.js`, `src/simulation/flow/flow.worker.js`다.

입력·결과·복사 버퍼는 최대 배치 크기로 확보해 재사용한다. 읽기 슬롯은 유휴 → 복사 제출 → 매핑 대기 → 읽기 → 매핑 해제 순으로만 재사용한다. jobId·planEpoch·step·batch·장치 세대를 대조한다. 검사용 슬롯은 기다리고 표시용 중간 프레임만 합친다.

GPU에서 유효 면적, 가중 절댓값 합과 편향을 부분 합산한다. 검증은 전체 표본을 읽어 CPU로 P95와 합계를 재계산한다. 일반 모드의 표본 대조는 부품별 고정 ID와 극값을 포함하며 전체 동등성 증거로 쓰지 않는다. 장치 손실 시 새 제출을 막고 대기 작업을 정리한다. 타임스탬프 미지원 시 완료까지의 벽시계를 남긴다.

## 원래 인수 시나리오

- `test/flow-timing.test.js`에 다음 사례를 추가하고 `node --test test/flow-timing.test.js`로 변경 전 실패를 확인한다. 슬롯 두 개를 모두 매핑 대기로 만들고 세 번째 검사, 이전 세대의 늦은 응답, 취소 후 재시작을 연속으로 발생시킨다.
- 위 범위에서 구현하고 같은 시험을 다시 실행한다. 배치 중복·누락이 없고 지연 역순에도 최종 결과가 동일하다. 취소·매핑 실패·장치 손실 뒤 살아 있는 버퍼와 대기 슬롯 수가 초기 수준으로 돌아온다.
- [공통 인수 절차](../simulation-design.md#165-검증과-산출물)에 따라 Chrome에서 확인한다. 단일·이중 읽기의 제출 횟수, 읽은 바이트, 최대 메모리, 화면 지연을 비교한다. 겹치는 GPU 실행 시간과 CPU 대기 시간을 더하지 않는다.
