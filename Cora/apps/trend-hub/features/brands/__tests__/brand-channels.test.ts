// 브랜드 하나에 여러 SNS 계정: 소유자만 추가·빼기, 중복·잘못된 링크 거절, 다른 사용자는 볼 수 없다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '@/lib/db/store';
import { brandChannelsAction, brandChannelsState } from '../channels/services/brand-channels';
import { releaseDenial } from '@/lib/http/release';

test('여러 플랫폼 계정을 붙이고 빼고, 중복·링크를 검사하고, 남의 브랜드는 막는다', () => {
  const s = new CoraStore(':memory:'),
    u = s.signup('channels@synthetic.test', 'synthetic-password'),
    other = s.signup('other-ch@synthetic.test', 'synthetic-password');
  try {
    const c = s.clients.save(u.id, {
      name: '롯데칠성(합성)',
      audience: '',
      goal: '',
      voice: '',
      visualRules: '',
      pillars: '',
      avoid: '',
      accent: '#205b4a',
    });
    brandChannelsAction(s, u.id, c.id, {
      action: 'add',
      platform: 'instagram',
      handle: '@chilsung_ig',
      url: 'https://www.instagram.com/chilsung_ig/',
    });
    const r = brandChannelsAction(s, u.id, c.id, {
      action: 'add',
      platform: 'tiktok',
      handle: 'chilsung_tt',
      note: '신제품 전용',
    });
    assert.deepEqual(
      r.channels.map(x => [x.platform, x.handle]),
      [
        ['instagram', 'chilsung_ig'],
        ['tiktok', 'chilsung_tt'],
      ]
    );
    assert.throws(
      () =>
        brandChannelsAction(s, u.id, c.id, {
          action: 'add',
          platform: 'instagram',
          handle: 'CHILSUNG_IG',
        }),
      /이미 등록/
    );
    assert.throws(
      () =>
        brandChannelsAction(s, u.id, c.id, {
          action: 'add',
          platform: 'youtube',
          handle: 'x',
          url: 'http://x.com',
        }),
      /https/
    );
    assert.throws(() => brandChannelsState(s, other.id, c.id), /NOT_FOUND|UNAUTHORIZED/);
    const after = brandChannelsAction(s, u.id, c.id, { action: 'remove', id: r.channels[0].id });
    assert.equal(after.channels.length, 1);
    assert.equal(
      releaseDenial('/api/cora/brand-channels', 'POST', { action: 'add' }, 'focused'),
      null
    );
  } finally {
    s.close();
  }
});
