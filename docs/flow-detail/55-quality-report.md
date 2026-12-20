# 55단계. 종합 검증과 신뢰도 표시

[전체 계획](README.md#36단계부터-55단계까지의-설계) · [54단계](54-device-policy.md) · [알고리즘](../simulation-algorithms.md#설비-주변-유동의-벽면-오차와-국소-세분화) · [개발 계약](../simulation-design.md#16-설비-주변-유동의-벽면-정확도와-webgpu-성능)

**설계 목표.** 계산 완료, 격자 민감도, 실험 일치, 속도 개선과 자동 채택을 각각 설명한다.

**[현재 구현과 검증 범위](results-36-55.md).** `scripts/check-wall-browser.mjs`로 벽면 연구, 지도 전환, 부품 선택, JSON 대조, 좁은 화면, 기준 형상, 원통 중단 및 CPU 복귀를 확인한다.

관련 회귀 시험은 `test/flow-research.test.js`에서 확인한다.

## 계산과 구현 경계

대상은 `src/simulation/flow/flow.worker.js`, `src/simulation/flow/validation.js`, `src/main.js`, `src/validation-panel.js`, `index.html`, `scripts/check-flow-browser.mjs`다.

결과 카드에서 요청·적용 장치, 레벨별 면적, 시간 안정성, 질량 수지, Cp·Cd·Cl, 원통 기준, 실험 비교와 비용을 순서대로 읽게 한다. 각 항목에 실제값·단위·기준·판정·사유를 표시한다. 부품 선택 시 지도와 표를 연결한다. 하단 해설과 내려받기는 동일한 판정 객체를 쓴다.

기존 2.0·3.0 예제와 새 보고서의 판독 회귀를 확인한다. 새 원자료만으로 면적과 하중 판정, 시간창, 다섯 쌍의 성능을 재계산한다. 측정한 조합과 미지원·중단·미실행 목록을 함께 저장한다. [3.0 결과](results-21-35.md)와 [4.0 결과](results-36-55.md)는 별도 기록으로 유지한다. 이후 [계산 근거 표시](../improvements/05-confidence.md)에서 추가한 `confidence.axes`는 과거 파일에 없을 수 있다.

## 원래 인수 시나리오

- `test/flow-dashboard.test.js`에 다음 사례를 추가하고 `node --test test/flow-dashboard.test.js`로 변경 전 실패를 확인한다. 최세밀 원통만 통과한 보고서, 자동차의 면적 부족, 실패한 장치 복구, 오래된 응답이 섞인 자료를 입력한다. 한 개의 성공 표시로 다른 실패를 덮지 못해야 한다.
- 위 범위에서 구현하고 같은 시험을 다시 실행한다. 화면과 JSON의 각 판정과 사유가 일치한다. 미측정값은 빈 값으로 남는다. 취소 뒤 완료 행은 유지되고 새 실행에 이전 선택 결과가 덮어쓰이지 않는다.
- [공통 인수 절차](../simulation-design.md#165-검증과-산출물)에 따라 Chrome에서 확인한다. 배포본 Chrome에서 네 상세 사례, 원통, 독립 형상, CPU 복귀와 중단·재실행을 확인한다. 탭과 카메라·부품 선택 보존, 390px와 데스크톱 화면, 콘솔 오류와 내려받기를 검사한다.
