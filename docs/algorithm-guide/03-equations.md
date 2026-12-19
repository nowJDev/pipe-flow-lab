# 해설 3단계 · 수식과 변수의 의미

[목차](README.md) · [이전 단계](02-flowcharts.md) · [다음 단계](04-evidence.md)

수식 하나에 질문 하나를 연결한다. 먼저 일반식과 단위를 읽을 수 있게 하고 [5단계](05-substitution.md)에서 사용자의 값을 대입한다. 이 문서의 식은 표시용이다. 반복 계산은 기존 해석기가 담당한다.

## 배관을 따라 얼마나 멀리 퍼지는가

전체 확산은 길이 방향의 1차원 열방정식으로 분포를 구한다. 소스 양쪽의 길이가 다르면 각각의 구간에서 거리를 정규화한다.

$$
\frac{\partial T}{\partial t}=\alpha\frac{\partial^2 T}{\partial s^2},
\qquad s_0=uL,\quad a=r s_0,\quad b=r(L-s_0).
$$

`s`는 관의 중심선을 따라 잰 길이(m), `u`는 소스 길이 비율, `L`은 관 길이(m), `r`은 설정한 확산 범위 비율이다. `α`는 열확산계수(m²/s)다. 실제 전체 모드는 표시 시간을 정규화하므로 재질을 입력해 시간 상수를 역산할 수 없다.

$$
q(x,\tau)=1-x-\sum_{n=1}^{\infty}\frac{2\sin(n\pi x)}{n\pi}\exp(-n^2\pi^2\tau).
$$

`x`는 한쪽 구간 길이로 나눈 소스까지의 거리, `τ`는 그 구간의 무차원 시간이다. 마지막에는 축 방향의 `q=1−x`를 사용한다. 둘레 보정과 고정 셀 처리는 [실제 구현식](../simulation-design.md#32-전체-확산과-국소-확산)을 따른다. 길이가 0인 쪽은 나눗셈에서 제외하고 소스 값이 우선한다.

## 국소 확산은 이웃에게서 얼마를 받는가

$$
Q_i^{n+1}=Q_i^n+\Delta t\left[D_s\sum_{j}w_{ij}(Q_j^n-Q_i^n)-\beta(Q_i^n-Q_0)\right].
$$

`Q`는 온도(°C) 또는 압력 분포 예제(bar), `Q₀`는 기준값, `Dₛ`는 표면 확산계수(m²/s), `β`는 감쇠율(1/s)이다. `wᵢⱼ`는 공유 면 길이를 셀 면적과 이웃 거리의 곱으로 나눈 값(1/m²)이다. 자유 셀은 네 방향의 전달량과 손실을 합산한다. 둘레 이음매는 연결하고 관 끝은 바깥 전달량이 0이다. 소스 셀의 값은 고정한다. 압력 분포에는 관내 유량·수격 예측을 적용할 수 없다.

## 유동장에서 색과 힘이 정해지는 과정

$$
\rho_{\rm lat}=\sum_{i=0}^{18} f_i,\quad
\mathbf{u}_{\rm lat}=\frac{\sum_i f_i\mathbf{c}_i}{\rho_{\rm lat}},\quad
f_i^*=f_i+\omega(f_i^{eq}-f_i).
$$

위 식은 이동·반사 후 분포 `fᵢ`에서 밀도와 속도를 얻고 평형 분포로 완화하는 BGK 충돌의 기본형이다. `cᵢ`는 [19개 격자 방향](07-explorers.md), `ω=1/τ`는 완화율이다. 가속 중에는 목표 속도 증가에 따른 평형 분포 차이도 더한다. 이 τ는 배관의 무차원 시간과 다른 양이다.

$$
\nu=\mu/\rho,\qquad Re_D=VD/\nu,\qquad q_\infty=\rho V^2/2,\qquad C_p=(p-p_{\rm ref})/q_\infty.
$$

`μ`는 점성계수(Pa·s), `ρ`는 공기 밀도(kg/m³), `ν`는 동점성계수(m²/s), `V`는 상대 풍속(m/s), `D`는 모델 기준 길이(m), `q∞`는 동압(Pa)이다. `Cp`는 무차원이고 선택점의 압력차는 `Cp × q∞`다. 격자 속도 `U=0.065`와 입력 풍속을 구분한다. 선택 지점에서 해석기가 반환한 Cp를 쓰며 색상 범례의 ±2로 자르지 않는다.

$$
\mathbf{J}_i=(f_{\rm out}+f_{\rm back})\mathbf{c}_i,\quad
C_d=\frac{F_D}{q_\infty A},\quad C_l=\frac{F_L}{q_\infty A},\quad
C_s=\frac{F_S}{q_\infty A},\quad C_m=\frac{\mathbf{M}\cdot\mathbf{e}_S}{q_\infty A L}.
$$

벽을 향한 분포와 실제 반사 분포로부터 벽이 받은 운동량 `Jᵢ`를 계산한다. [하중 정의](../flow-detail/06-physical-loads.md)에 따라 유동·위·옆 축의 힘(N)과 기준점에 대한 모멘트(N·m)를 적분한다. `A`는 기준 면적(m²), 여기서 `L`은 모멘트 기준 길이(m)다. `eS`는 옆 방향 단위벡터다. 선택한 정점 하나의 Cp로 전체 힘을 환산할 수 없다.

## 개발 및 검증 순서

- [x] `test/guide-equations.test.js`에서 모드별 식 ID, 기호·단위 누락, 잘못된 식의 격리를 검사한다. `node --test test/guide-equations.test.js`로 모듈 부재를 확인한다.
- [x] `guide/equations.js`의 `equationsFor(tab, mode)`가 식 ID·질문·고정 TeX·평문·변수 배열을 반환한다. [KaTeX 옵션](https://katex.org/docs/options.html)에서 `trust: false`와 `throwOnError: true`를 사용하고 각 식의 오류를 개별 처리한다. 수식과 로컬 CSS·폰트는 해설을 열 때 불러온다. 긴 식은 등호 단위로 나눈다.
- [x] 모든 식을 파싱하고 단위와 축을 검사한다. Chrome에서 실패한 식의 평문, 폰트 로딩 실패 시 읽기, 200% 확대, 키보드 이동을 확인한다. [공통 검사](README.md#공통-구현-규칙)를 마친다.

## 구현 확인

전체·국소와 유동 수식 여섯 개의 변환을 시험했다. Chrome에서 수식 스크립트 및 폰트를 각각 차단했을 때도 평문이 열렸다. 1440×980의 200% 확대와 같은 720×490 CSS 픽셀에서도 문서 가로 넘침이 없었다.
