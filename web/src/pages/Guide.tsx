import { useNavigate } from 'react-router-dom';
import { APP_NAME } from '../brand';

type Section = { title: string; items: string[]; ab?: boolean };

const SECTIONS: Section[] = [
  { title: '준비물', items: [
    '모두가 같이 볼 공용 화면 1대 (태블릿·TV·노트북 또는 이 앱)',
    '참여자 각자의 폰 (앱 설치 없이 링크로 들어와요)',
    '인터넷 연결',
  ] },
  { title: '1. 방 만들기 (방장)', items: [
    '공용 화면에서 "방 만들기"를 눌러요.',
    '화면에 QR 코드와 4자리 방 코드가 나와요. "링크 공유하기"로 단톡방에 초대 링크를 보낼 수도 있어요.',
    '방장도 같이 하려면 자기 폰으로 QR을 찍고 참여자로 들어오세요.',
  ] },
  { title: '2. 참여하기 (참여자)', items: [
    'QR을 찍거나 링크를 누르거나, 홈에서 방 코드를 입력해요.',
    '닉네임을 정하면 대기실에 이름이 떠요.',
  ] },
  { title: '3. 게임 설정 (방장)', items: [
    '팩: 일상 · 친구 · 회사 · 가족 · 교회 · 커플 중 모임에 맞는 걸 골라요.',
    '수위: 순한맛 · 중간맛 · 매운맛. 고른 맛의 질문만 나와요.',
    '대상자당 질문: 주인공 한 명에게 몇 문제를 낼지 정해요.',
    '다 됐으면 "시작하기"!',
  ], ab: true },
  { title: '4. 게임 진행', items: [
    '매 차례 한 명이 주인공이 돼요. 모두가 한 번씩 주인공이 될 때까지 순서대로 돌아가요.',
    '주인공은 자기 폰에서 A와 B 중 진짜 마음을 골라요. 이 순간만은 솔직해지기!',
    '나머지는 "주인공이라면 뭘 골랐을까?"를 맞혀요.',
    '다 내면 방장이 "공개"를 눌러요. 주인공의 선택과 틀린 사람이 크게 나와요.',
  ] },
  { title: '5. 점수', items: [
    '주인공의 선택을 맞히면 1점이에요.',
    '주인공은 점수가 없어요. 솔직하게만 골라 주세요.',
  ] },
  { title: '6. 이야기 타임', items: [
    '공개가 끝나면 주인공에게 꼬리 질문이 나와요. 왜 그걸 골랐는지 이야기를 나눠 보세요.',
    '방장이 "다음"을 누르면 다음 질문이나 다음 주인공으로 넘어가요.',
  ] },
  { title: '7. 게임 끝', items: [
    '모두가 주인공을 마치면 "너 마음 제일 잘 아는 사람" 1등과 순위, 명장면이 나와요.',
    '"결과 카드 공유하기"로 결과 이미지를 단톡방에 올릴 수 있어요.',
    '"같은 멤버로 한 판 더"를 누르면 같은 방, 같은 닉네임으로 바로 다시 할 수 있어요.',
  ] },
  { title: '알아두면 좋아요', items: [
    '누가 나가면 방장 화면에 "나감"으로 표시돼요. 같은 링크로 다시 들어오면 이어서 할 수 있어요.',
    '주인공이 나가서 진행이 멈추면 방장이 "이 대상자 건너뛰기"를 누를 수 있어요.',
    '주인공이 낸 뒤 잠시 기다리면, 안 낸 사람은 빼고 공개할 수 있어요.',
    '방장 화면은 게임 중에 꺼지지 않아요.',
    '게임이 끝나면 방장 화면의 "방 닫기"로 방을 정리해 주세요. 하루 동안 쓰지 않은 방은 자동으로 사라져요.',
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
    </main>
  );
}
