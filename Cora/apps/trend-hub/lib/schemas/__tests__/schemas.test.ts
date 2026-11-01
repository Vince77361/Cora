import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loginSchema, signupSchema } from '@/lib/schemas/auth';
import { brandSchema, clientSchema } from '@/lib/schemas/brand';
import { validateBrand } from '@/features/card-editor/utils/model';
import { validateClient } from '@/features/brands/services/clients';

const issues = (r: {
  success: boolean;
  error?: { issues: { path: PropertyKey[]; message: string }[] };
}) => Object.fromEntries((r.error?.issues ?? []).map(i => [i.path.join('.'), i.message]));

test('비밀번호가 10자 미만이면 거부한다', () => {
  for (const schema of [loginSchema, signupSchema]) {
    const r = schema.safeParse({ email: 'a@b.co', password: '123456789' });
    assert.ok(!r.success);
    assert.equal(issues(r).password, '비밀번호는 10~128자로 적어 주세요.');
  }
  assert.ok(loginSchema.safeParse({ email: 'a@b.co', password: '1234567890' }).success);
  assert.ok(!loginSchema.safeParse({ email: 'a@b.co', password: 'x'.repeat(129) }).success);
});

test('이메일 형식을 확인하고, 앞뒤 공백과 대문자는 정리한다', () => {
  const bad = loginSchema.safeParse({ email: 'not-email', password: '1234567890' });
  assert.ok(!bad.success);
  assert.equal(issues(bad).email, '이메일 형식을 확인해 주세요.');
  const ok = signupSchema.parse({
    email: '  A@B.CO ',
    password: '1234567890',
    consent: true,
    ageConfirmed: true,
  });
  assert.equal(ok.email, 'a@b.co');
});

test('브랜드 이름이 비면 거부한다', () => {
  const r = brandSchema.safeParse({
    name: '   ',
    audience: '',
    goal: '',
    accent: '#205b4a',
    notes: '',
  });
  assert.ok(!r.success);
  assert.equal(issues(r).name, '브랜드 이름을 입력해 주세요.');
  const c = clientSchema.safeParse({ name: '', accent: '#205b4a' });
  assert.ok(!c.success);
  assert.equal(issues(c).name, '브랜드 이름을 입력해 주세요.');
});

test('옛 validateBrand가 받던 값은 새 스키마도 받는다', () => {
  const samples = [
    { name: '모퉁이 책방', audience: '동네 독자', goal: '방문', accent: '#205b4a', notes: '' },
    { name: '가', audience: '', goal: '', accent: '#ABCDEF', notes: '메모' },
    {
      name: ' 앞뒤 공백 ',
      audience: 'a'.repeat(160),
      goal: 'b'.repeat(200),
      accent: '#000000',
      notes: 'n'.repeat(2000),
    },
    { name: 'N'.repeat(80), audience: '20대', goal: '인지도', accent: '#ffffff' },
    {
      name: '이모지 😀',
      audience: '한글·English',
      goal: '1,000명',
      accent: '#12ab34',
      notes: '줄\n바꿈',
    },
  ];
  for (const s of samples) {
    assert.doesNotThrow(() => validateBrand(s), JSON.stringify(s).slice(0, 40));
    const r = brandSchema.safeParse(s);
    assert.ok(r.success, JSON.stringify(issues(r)));
  }
});

test('옛 validateBrand가 거부하던 값은 새 스키마도 거부한다', () => {
  const bad = [
    { name: '', audience: '', goal: '', accent: '#205b4a' },
    { name: 'x'.repeat(81), audience: '', goal: '', accent: '#205b4a' },
    { name: '이름', audience: 'a'.repeat(161), goal: '', accent: '#205b4a' },
    { name: '이름', audience: '', goal: '', accent: 'red' },
    { name: '이름', audience: '', goal: '', accent: '#205b4a', notes: 'n'.repeat(2001) },
  ];
  for (const s of bad) {
    assert.throws(() => validateBrand(s));
    assert.ok(!brandSchema.safeParse(s).success, JSON.stringify(s).slice(0, 40));
  }
});

test('옛 validateClient가 받던 값은 clientSchema도 받는다', () => {
  const samples = [
    {
      name: '고객사',
      audience: '',
      goal: '',
      voice: '',
      visualRules: '',
      pillars: '',
      avoid: '',
      accent: '#205b4a',
    },
    { name: '고객사', accent: '' },
    {
      name: '고객사',
      voice: 'v'.repeat(2000),
      ruleEvidence: 'e'.repeat(1000),
      changeNote: 'c'.repeat(500),
      accent: '#123abc',
    },
    {
      name: '고객사',
      font: 'pretendard',
      background: '#ffffff',
      textColor: '#111111',
      accent: '#205b4a',
    },
  ];
  for (const s of samples) {
    assert.doesNotThrow(() => validateClient(s), JSON.stringify(s).slice(0, 40));
    const r = clientSchema.safeParse(s);
    assert.ok(r.success, JSON.stringify(issues(r)));
  }
});
