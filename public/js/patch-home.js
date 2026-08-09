/**
 * 메인 페이지 — 소스 자동 주입 퀵 카드
 * 입력 폼은 /patch/result 스튜디오로 위임. 카드는 링크 라우팅만 담당.
 */
(function initPatchHomeCards() {
  if (document.body?.dataset?.page !== 'index') return;

  // 카드 전체가 클릭 가능한 보조 UX (버튼 외 영역 클릭 시에도 스튜디오 이동)
  document.querySelectorAll('.home-quick-action-card').forEach((card) => {
    const link = card.querySelector('.home-quick-action-btn');
    if (!link) return;
    card.addEventListener('click', (e) => {
      if (e.target.closest('a')) return;
      window.location.href = link.href;
    });
    card.style.cursor = 'pointer';
  });
})();
