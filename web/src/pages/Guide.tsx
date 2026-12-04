import { useNavigate } from 'react-router-dom';
import { APP_NAME } from '../brand';

type Section = { title: string; items: string[]; ab?: boolean };

const SECTIONS: Section[] = [
  { title: '준비물', items: [
    '참여자 각자의 폰 (앱 설치 없이 링크로 들어와요)',
    '큰 화면은 선택이에요. 태블릿·TV·노트북이 있으면 "TV로 보기"로 같이 띄울 수 있어요.',
    '인터넷 연결',
  ] },
  { title: '1. 방 만들기 (만드는 사람)', items: [
    '내 폰에서 "방 만들기"를 눌러요.',
    '만든 사람도 닉네임을 정하고 다른 사람들과 똑같이 플레이해요. 진행 버튼은 만든 사람 폰 아래의 "진행" 바에만 나와요.',
    'QR 코드와 4자리 방 코드가 나와요. 옆 사람에게 QR을 보여주거나 "링크 공유하기"로 단톡방에 초대 링크를 보낼 수 있어요.',
  ] },
  { title: '2. 참여하기 (참여자)', items: [
    'QR을 찍거나 링크를 누르거나, 홈에서 방 코드를 입력해요.',
    '닉네임을 정하면 대기실에 이름이 떠요.',
  ] },
  { title: '3. 게임 설정 (만드는 사람)', items: [
    '팩: 일상 · 친구 · 회사 · 가족 · 교회 · 커플 중 모임에 맞는 걸 골라요.',
    '수위: 순한맛 · 중간맛 · 매운맛. 고른 맛의 질문만 나와요.',
    '대상자당 질문: 주인공 한 명에게 몇 문제를 낼지 정해요.',
    '다 됐으면 아래 "시작하기"!',
  ], ab: true },
  { title: '4. 게임 진행', items: [
    '매 차례 한 명이 주인공이 돼요. 모두가 한 번씩 주인공이 될 때까지 순서대로 돌아가요.',
    '질문과 결과는 모두의 폰에 나와요. 큰 화면이 없어도 괜찮아요.',
    '주인공은 자기 폰에서 A와 B 중 진짜 마음을 골라요. 이 순간만은 솔직해지기!',
    '나머지는 "주인공이라면 뭘 골랐을까?"를 맞혀요. 공개 전에는 만든 사람도 남의 선택을 볼 수 없어요.',
    '다 내면 만든 사람이 진행 바의 "공개하기"를 눌러요. 주인공의 선택과 틀린 사람이 모두의 폰에 나와요.',
  ] },
  { title: 'TV로 보기 (선택)', items: [
    '만든 사람 폰의 진행 바에서 "TV로 보기"를 누르면 QR과 주소가 나와요.',
    '태블릿·TV·노트북 브라우저에서 그 주소를 열면 질문과 결과를 큰 글씨로 같이 볼 수 있어요.',
    '큰 화면은 보기만 하는 화면이라 버튼이 없어요. 진행은 계속 만든 사람 폰에서 해요.',
    '큰 화면은 켜 둔 동안 꺼지지 않아요.',
  ] },
  { title: '5. 점수', items: [
    '주인공의 선택을 맞히면 1점이에요.',
    '주인공은 점수가 없어요. 솔직하게만 골라 주세요.',
  ] },
  { title: '6. 이야기 타임', items: [
    '공개가 끝나면 주인공에게 꼬리 질문이 나와요. 왜 그걸 골랐는지 이야기를 나눠 보세요.',
    '만든 사람이 "다음"을 누르면 다음 질문이나 다음 주인공으로 넘어가요.',
  ] },
  { title: '7. 게임 끝', items: [
    '모두가 주인공을 마치면 "너 마음 제일 잘 아는 사람" 1등과 순위, 명장면이 모두의 폰에 나와요.',
    '"결과 공유하기"로 결과 링크를, "이미지로 저장"으로 결과 카드 이미지를 단톡방에 올릴 수 있어요.',
    '만든 사람이 "같은 멤버로 한 판 더"를 누르면 같은 방, 같은 닉네임으로 바로 다시 할 수 있어요.',
  ] },
  { title: '알아두면 좋아요', items: [
    '누가 나가면 "나감"으로 표시돼요. 같은 링크로 다시 들어오면 이어서 할 수 있어요.',
    '주인공이 나가서 진행이 멈추면 만든 사람이 "이 주인공 건너뛰기"를 누를 수 있어요.',
    '주인공이 낸 뒤 잠시 기다리면, 안 낸 사람은 빼고 공개할 수 있어요.',
    '진행 넘기기: 만든 사람이 먼저 가야 하면 진행 바의 "진행 넘기기"로 다른 사람에게 진행을 넘길 수 있어요. 대기실에서도 돼요.',
    '진행 맡기: 만든 사람이 한참 자리를 비우면 다른 사람 폰에 "진행 맡기" 버튼이 나와요. 누르면 그 사람 폰에서 이어서 진행해요.',
    '게임이 끝나면 진행 바의 "방 닫기"로 방을 정리해 주세요. 하루 동안 쓰지 않은 방은 자동으로 사라져요.',
  ] },
];

export default function Guide() {
  const nav = useNavigate();
  return (
    <main className="guide">
      <header className="guide-bar">
        <button type="button" className="home-btn" onClick={() => nav('/')} data-testid="guide-back">← 홈</button>
        <h1 className="guide-title">{APP_NAME} 가이드</h1>
      </header>

      <section className="card guide-intro">
        <img src="./favicon.svg" alt="" width="56" height="56" className="guide-logo" />
        <h2>한 줄 소개</h2>
        <p>친구 한 명이 밸런스게임 질문에 솔직하게 고르면, 나머지는 그 친구가 뭘 골랐을지 맞히는 게임이에요. "너 마음, 내가 제일 잘 알지!"</p>
      </section>

      {SECTIONS.map((s) => (
        <section className="card" key={s.title} data-testid="guide-section">
          <h2>{s.title}</h2>
          {s.ab && (
            <div className="guide-ab" aria-hidden="true">
              <span className="ab-item"><span className="tag">A</span></span>
              <span className="ab-item b"><span className="tag">B</span></span>
            </div>
          )}
          <ul>{s.items.map((t) => <li key={t}>{t}</li>)}</ul>
        </section>
      ))}

      <footer className="guide-foot">
        <a href="./privacy.html" target="_blank" rel="noopener noreferrer" data-testid="privacy-link">개인정보처리방침</a>
      </footer>
    </main>
  );
}
