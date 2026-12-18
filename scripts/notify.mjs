// issues.json이 바뀌면 로그인한 사용자별 설정에 맞춰 웹 푸시를 보냅니다.
// GitHub Actions에서 실행 (.github/workflows/notify.yml)
import admin from 'firebase-admin';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const SITE = 'https://rsunghuy2006.github.io/vigilant-octo-goggles/';
const GENERIC = /^(한국|국내|글로벌|해외|논문|연구|투자|비즈니스|규제|정책|단기|중기|확인|요약|팔로우업)/;

const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || 'null');
if (!sa) { console.log('FIREBASE_SERVICE_ACCOUNT 비밀 값이 없어 건너뜁니다.'); process.exit(0); }
admin.initializeApp({ credential: admin.credential.cert(sa) });
const db = admin.firestore();
const fcm = admin.messaging();

const cid = (c, iss, i) => c.id || `${iss.id}-${i}`;
const textOf = c => [c.title, c.summary, c.why, c.followup, ...(c.tags || []), ...(c.topics || []), ...(c.points || [])].join(' ').toLowerCase();
const topicsOf = c => {
  if (c.topics?.length) return c.topics;
  const t = (c.tags || []).filter(x => !GENERIC.test(x));
  return t.length ? t : [c.title];
};
const cut = (s, n) => (s = String(s || '')).length > n ? s.slice(0, n - 1) + '…' : s;

function load(ref) {
  if (!ref || /^0+$/.test(ref)) return { issues: [] };
  try { return JSON.parse(execSync(`git show ${ref}:issues.json`, { encoding: 'utf8', maxBuffer: 64e6 })); }
  catch { return { issues: [] }; }
}

async function sendTo(uid, tokens, msgs) {
  const dead = [];
  let ok = 0;
  for (const token of tokens) {
    for (const m of msgs) {
      try {
        await fcm.send({
          token,
          data: { title: m.title, body: m.body, link: m.link, tag: m.tag },
          webpush: { headers: { Urgency: 'high', TTL: '86400' } },
        });
        ok++;
      } catch (e) {
        const code = e?.errorInfo?.code || e?.code || '';
        console.log(`  보내기 실패 (${uid.slice(0, 6)}…): ${code}`);
        if (/registration-token-not-registered|invalid-registration-token|invalid-argument/.test(code)) { dead.push(token); break; }
      }
    }
  }
  if (dead.length) await db.doc(`users/${uid}`).update({ tokens: admin.firestore.FieldValue.arrayRemove(...dead) });
  return ok;
}

// 테스트: 특정 이메일 계정에만 시험 알림
if (process.env.TEST_EMAIL) {
  const snap = await db.collection('users').where('email', '==', process.env.TEST_EMAIL.trim()).get();
  if (snap.empty) { console.log('그 이메일로 가입한 계정이 없어요.'); process.exit(1); }
  for (const d of snap.docs) {
    const tokens = d.data().tokens || [];
    console.log(`기기 ${tokens.length}대에 시험 알림`);
    const n = await sendTo(d.id, tokens, [{ title: 'AI·디지털헬스 브리프', body: '시험 알림이에요. 이 알림이 보이면 설정 완료!', link: SITE, tag: 'test' }]);
    console.log(`보냄: ${n}`);
  }
  process.exit(0);
}

const before = load(process.env.BEFORE);
const after = JSON.parse(readFileSync('issues.json', 'utf8'));
const oldIssues = new Set(before.issues.map(i => i.id));
const oldCards = new Set(before.issues.flatMap(iss => (iss.cards || []).map((c, i) => `${iss.id}/${cid(c, iss, i)}`)));

const newIssues = after.issues.filter(i => !oldIssues.has(i.id));
const newCards = after.issues.flatMap(iss => (iss.cards || []).map((c, i) => ({ c, iss, id: cid(c, iss, i) })))
  .filter(x => !x.c.cover && !oldCards.has(`${x.iss.id}/${x.id}`));
console.log(`새 호 ${newIssues.length}개, 새 카드 ${newCards.length}장`);
if (!newIssues.length && !newCards.length) process.exit(0);

const head = iss => {
  const cover = (iss.cards || []).find(c => c.cover);
  return cover?.points?.[0] || (iss.cards || []).find(c => !c.cover)?.title || '새 소식이 올라왔어요.';
};
const daily = newIssues.find(i => i.cat === 'daily');
const weekly = newIssues.find(i => i.cat === 'weekly') || newIssues.find(i => i.cat === 'outlook');

const users = await db.collection('users').get();
let total = 0;
for (const u of users.docs) {
  const d = u.data();
  const tokens = d.tokens || [];
  if (!tokens.length) continue;
  const p = { weekly: true, daily: false, interest: true, ...(d.prefs || {}) };
  const msgs = [];

  if (p.interest) {
    const likes = d.likes || {};
    const hits = [];
    for (const { c, iss, id } of newCards) {
      if (likes[id]) continue;
      const t = textOf(c);
      for (const [lid, l] of Object.entries(likes)) {
        const topic = (l.topics || []).find(k => k && k.length >= 2 && t.includes(String(k).toLowerCase()));
        if (topic || (c.followup && t.includes(String(l.title || '').toLowerCase().slice(0, 12)))) {
          hits.push({ c, iss, topic: topic || cut(l.title, 16) });
          break;
        }
      }
    }
    if (hits.length) {
      const h = hits[0];
      msgs.push({
        title: `관심 소식: ${h.topic}`,
        body: cut(h.c.title, 80) + (hits.length > 1 ? ` 외 ${hits.length - 1}건` : ''),
        link: SITE + '#saved', tag: 'interest',
      });
    }
  }
  if (p.weekly && weekly) msgs.push({ title: `주간 브리프 업데이트 · ${weekly.label}`, body: cut(head(weekly), 100), link: SITE + '#weekly', tag: 'weekly' });
  if (p.daily && daily) msgs.push({ title: `일간 브리프 · ${daily.label}`, body: cut(head(daily), 100), link: SITE + '#daily', tag: 'daily' });

  if (!msgs.length) continue;
  console.log(`사용자 ${u.id.slice(0, 6)}…: 알림 ${msgs.length}개 × 기기 ${tokens.length}대`);
  total += await sendTo(u.id, tokens, msgs);
}
console.log(`총 ${total}건 보냄`);
