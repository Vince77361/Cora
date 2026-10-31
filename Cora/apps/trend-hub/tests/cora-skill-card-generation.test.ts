import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CoraStore } from '../lib/cora/store';
import { clientSkills, type ClientSkillUse } from '../lib/cora/client-skills';
import { outline, sampleBrief, ideasFor, validateDraft } from '../lib/cora/model';
import {
  generateSkillCards,
  CardSkillStaleError,
  CardSkillLimitError,
} from '../lib/cora/skill-card-generation';
import { usageSettlement, type UsageEvidence } from '../lib/cora/usage-settlement';
import { GenerationResponseError } from '../lib/cora/generation-receipt';
const fields = {
  name: '스킬 원문 이름',
  procedure: '순서1 <script>외부 실행</script>\n순서2',
  template: '제목 {{자료}}',
  prohibited: '자료 밖 날짜 금지',
  checklist: '실제 사진과 글자를 사람이 확인',
  enabled: true,
};
function setup(file = ':memory:') {
  const s = new CoraStore(file),
    u = s.signup('cards-skills@synthetic.test', 'synthetic-password'),
    ed = s.signup('cards-editor@synthetic.test', 'synthetic-password'),
    other = s.signup('cards-other@synthetic.test', 'synthetic-password');
  const c = s.clients.save(u.id, { name: '동일 이름', accent: '#205b4a' }),
    b = s.clients.save(u.id, { name: '동일 이름', accent: '#205b4a' }),
    p = s.save(u.id, { ...outline(sampleBrief, ideasFor(sampleBrief)[0]), clientId: c.id })!,
    m = clientSkills(s),
    skill = m.save(u.id, c.id, fields),
    use = m.prepareUse(u.id, c.id, skill.id, 1, p.id, 1),
    db = s.module('binding-db', x => x);
  return { s, u, ed, other, c, b, p, m, skill, use, db };
}
type F = ReturnType<typeof setup>;
const data = (f: F) =>
  Object.fromEntries(
    (
      f.db.prepare("select name from sqlite_master where type='table' order by name").all() as {
        name: string;
      }[]
    ).map(({ name }) => [
      name,
      JSON.stringify(f.db.prepare('SELECT * FROM "' + name + '" ORDER BY rowid').all()),
    ])
  );
const reference = (u: ClientSkillUse) => ({
  id: u.id,
  clientId: u.clientId,
  projectId: u.projectId,
  projectVersion: u.projectVersion,
  skillId: u.skillId,
  skillVersion: u.skillVersion,
  requestedBy: u.requestedBy,
  createdAt: u.createdAt,
});
const evidence: UsageEvidence = {
  source: 'provider_response',
  provider: 'synthetic',
  model: 'fixture',
  inputTokens: 10,
  outputTokens: 2,
  cacheHitInputTokens: 0,
  cacheMissInputTokens: 10,
  partial: false,
};
const answer = (f: F) => ({
  text: JSON.stringify({
    slides: f.p.slides.map((_, i) => ({ headline: '합성 ' + i, body: '제공 자료 확인' })),
    caption: '합성 초안',
  }),
  provider: 'synthetic',
  model: 'fixture',
  cost: null,
  usage: evidence,
});
const run = (
  f: F,
  generate: (
    actor: string,
    prompt: string,
    format?: 'text' | 'json'
  ) => Promise<ReturnType<typeof answer>>,
  actor = f.u.id,
  base = f.p,
  useId: unknown = f.use.id,
  current = () => true
) => generateSkillCards(f.s, actor, base, '사용자 지시', useId, generate, current);
test('explicit current use applies exact frozen fields once, records only its version reference on the actor run, never saves the draft', async () => {
  const f = setup();
  try {
    const old = f.s.get(f.u.id, f.p.id),
      saved = f.m.use(f.u.id, f.c.id, f.use.id);
    let calls = 0,
      prompt = '';
    const result = await run(f, async (actor, p, format) => {
      calls++;
      assert.equal(actor, f.u.id);
      assert.equal(format, 'json');
      prompt = p;
      return answer(f);
    });
    result.assertCurrent();
    assert.equal(calls, 1);
    const segment = prompt.split('<client-skill-json>')[1].split('</client-skill-json>')[0];
    assert.deepEqual(JSON.parse(segment), {
      name: fields.name,
      procedure: fields.procedure,
      template: fields.template,
      prohibited: fields.prohibited,
      checklist: fields.checklist,
    });
    assert.ok(prompt.includes('사용자 제작 지시:사용자 지시'));
    assert.ok(prompt.includes('현재 브랜드 규칙 안'));
    assert.equal(result.draft.workStatus, 'draft');
    assert.deepEqual(result.use, f.use);
    assert.deepEqual(f.s.get(f.u.id, f.p.id), old);
    assert.deepEqual(f.m.use(f.u.id, f.c.id, f.use.id), saved);
    const rows = f.db
      .prepare("select id,data from work_items where user_id=? and kind='run'")
      .all(f.u.id) as { id: string; data: string }[];
    assert.equal(rows.length, 1);
    assert.deepEqual(JSON.parse(rows[0].data).clientSkillUse, reference(f.use));
    assert.deepEqual(usageSettlement(f.s).detail(f.u.id, rows[0].id).layers.usage, evidence);
  } finally {
    f.s.close();
  }
});
test('missing, malformed, foreign client and other actor use selections refuse without call, run or schema changes', async () => {
  const f = setup();
  try {
    let calls = 0;
    const g = async () => {
      calls++;
      return answer(f);
    };
    for (const id of [undefined, null, '', f.p.id]) {
      const before = data(f);
      await assert.rejects(generateSkillCards(f.s, f.u.id, f.p, '사용자 지시', id, g));
      assert.deepEqual(data(f), before);
    }
    for (const [actor, base] of [
      [f.other.id, f.p],
      [f.u.id, { ...f.p, clientId: f.b.id }],
      [f.u.id, { ...f.p, clientId: undefined }],
    ] as const) {
      const before = data(f);
      await assert.rejects(run(f, g, actor, base as typeof f.p));
      assert.deepEqual(data(f), before);
    }
    assert.equal(calls, 0);
  } finally {
    f.s.close();
  }
});
test('old or disabled skill versions block before run; old use bytes stay available as history', async () => {
  const f = setup();
  try {
    f.m.save(f.u.id, f.c.id, { ...fields, enabled: false }, f.skill.id, 1);
    const before = data(f);
    let calls = 0;
    await assert.rejects(
      run(f, async () => {
        calls++;
        return answer(f);
      }),
      CardSkillStaleError
    );
    assert.equal(calls, 0);
    assert.deepEqual(data(f), before);
    assert.deepEqual(f.m.use(f.u.id, f.c.id, f.use.id).use, f.use);
  } finally {
    f.s.close();
  }
});
test('edited input, changed stored version, moved and deleted work block before run', async () => {
  for (const kind of ['input', 'version', 'client', 'deleted']) {
    const f = setup();
    try {
      let base = f.p;
      if (kind === 'input') base = { ...base, caption: '저장 전 변경' };
      if (kind === 'version') f.s.save(f.u.id, { ...f.p, caption: '새 저장' }, f.p.id, 1);
      if (kind === 'client') f.s.save(f.u.id, { ...f.p, clientId: f.b.id }, f.p.id, 1);
      if (kind === 'deleted') f.db.prepare('DELETE FROM projects WHERE id=?').run(f.p.id);
      const before = data(f);
      let calls = 0;
      await assert.rejects(
        run(
          f,
          async () => {
            calls++;
            return answer(f);
          },
          f.u.id,
          base
        ),
        CardSkillStaleError
      );
      assert.equal(calls, 0);
      assert.deepEqual(data(f), before);
    } finally {
      f.s.close();
    }
  }
});
test('accepted editor uses own prepared snapshot, owner cannot silently execute another actor snapshot', async () => {
  const f = setup();
  try {
    const member = f.s.team.invite(f.u.id, f.ed.email, 'editor', undefined, [f.c.id]);
    f.s.team.respond(f.ed.id, member.id, true, member.version);
    const own = f.m.prepareUse(f.ed.id, f.c.id, f.skill.id, 1, f.p.id, 1);
    let calls = 0;
    const g = async () => {
      calls++;
      return answer(f);
    };
    const before = data(f);
    await assert.rejects(run(f, g, f.ed.id), CardSkillStaleError);
    assert.deepEqual(data(f), before);
    const out = await run(f, g, f.ed.id, f.p, own.id);
    assert.equal(out.use.requestedBy, f.ed.id);
    assert.equal(calls, 1);
    const after = data(f);
    await assert.rejects(run(f, g, f.u.id, f.p, own.id), CardSkillStaleError);
    assert.deepEqual(data(f), after);
  } finally {
    f.s.close();
  }
});
test('revoked editor during await gets no answer; its one call usage remains bound', async () => {
  const f = setup();
  try {
    const member = f.s.team.invite(f.u.id, f.ed.email, 'editor', undefined, [f.c.id]);
    f.s.team.respond(f.ed.id, member.id, true, member.version);
    const own = f.m.prepareUse(f.ed.id, f.c.id, f.skill.id, 1, f.p.id, 1);
    let calls = 0;
    await assert.rejects(
      run(
        f,
        async () => {
          calls++;
          const active = f.s.team.overview(f.u.id).members.find(x => x.id === member.id)!;
          f.s.team.update(f.u.id, member.id, 'editor', [], [], active.version);
          return answer(f);
        },
        f.ed.id,
        f.p,
        own.id
      ),
      /NOT_FOUND/
    );
    assert.equal(calls, 1);
    const row = f.db
      .prepare("select id from work_items where user_id=? and kind='run'")
      .get(f.ed.id) as { id: string };
    assert.deepEqual(usageSettlement(f.s).detail(f.ed.id, row.id).layers.usage, evidence);
  } finally {
    f.s.close();
  }
});
test('source or skill changes from another SQLite connection during await discard the reply without retry', async () => {
  for (const kind of ['skill', 'work']) {
    const dir = mkdtempSync(join(tmpdir(), 'skill-card-')),
      f = setup(join(dir, 'test.sqlite')),
      second = new CoraStore(join(dir, 'test.sqlite'));
    try {
      let calls = 0;
      await assert.rejects(
        run(f, async () => {
          calls++;
          if (kind === 'skill')
            clientSkills(second).save(
              f.u.id,
              f.c.id,
              { ...fields, procedure: '다른 연결 수정' },
              f.skill.id,
              1
            );
          else second.save(f.u.id, { ...f.p, caption: '다른 연결 저장' }, f.p.id, 1);
          return answer(f);
        }),
        CardSkillStaleError
      );
      assert.equal(calls, 1);
      assert.deepEqual(f.m.use(f.u.id, f.c.id, f.use.id).use, f.use);
    } finally {
      second.close();
      f.s.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }
});
test('same-version raw work byte changes and use-body changes are caught after await', async () => {
  for (const kind of ['work', 'use']) {
    const f = setup();
    try {
      let calls = 0;
      await assert.rejects(
        run(f, async () => {
          calls++;
          const table = kind === 'work' ? 'projects' : 'client_skill_uses',
            id = kind === 'work' ? f.p.id : f.use.id;
          const row = f.db.prepare('select body from ' + table + ' where id=?').get(id) as {
            body: string;
          };
          f.db
            .prepare('update ' + table + ' set body=? where id=?')
            .run(JSON.stringify({ ...JSON.parse(row.body), privateSameVersionMarker: 1 }), id);
          return answer(f);
        }),
        CardSkillStaleError
      );
      assert.equal(calls, 1);
    } finally {
      f.s.close();
    }
  }
});
test('session loss before reservation and during await refuses output, no automatic call', async () => {
  for (const late of [false, true]) {
    const f = setup();
    try {
      let current = late,
        calls = 0;
      const before = data(f);
      await assert.rejects(
        run(
          f,
          async () => {
            calls++;
            current = false;
            return answer(f);
          },
          f.u.id,
          f.p,
          f.use.id,
          () => current
        ),
        CardSkillStaleError
      );
      assert.equal(calls, late ? 1 : 0);
      if (!late) assert.deepEqual(data(f), before);
    } finally {
      f.s.close();
    }
  }
});
test('malformed card replies and provider failures preserve usage on the selected run and never retry', async () => {
  for (const failing of [false, true]) {
    const f = setup();
    try {
      let calls = 0;
      await assert.rejects(
        run(f, async () => {
          calls++;
          if (failing)
            throw new GenerationResponseError({
              provider: 'synthetic',
              model: 'fixture',
              cost: null,
              usage: evidence,
            });
          return {
            ...answer(f),
            text: JSON.stringify({
              slides: [{ headline: '하나', body: '장수 오류' }],
              caption: 'x',
            }),
          };
        })
      );
      assert.equal(calls, 1);
      const row = f.db
        .prepare("select id,data from work_items where user_id=? and kind='run'")
        .get(f.u.id) as { id: string; data: string };
      assert.deepEqual(usageSettlement(f.s).detail(f.u.id, row.id).layers.usage, evidence);
      assert.deepEqual(JSON.parse(row.data).clientSkillUse, reference(f.use));
      assert.deepEqual(f.s.get(f.u.id, f.p.id), f.p);
    } finally {
      f.s.close();
    }
  }
});
test('daily limit and invalid instructions refuse before provider or extra run', async () => {
  const f = setup();
  try {
    let calls = 0;
    const g = async () => {
      calls++;
      return answer(f);
    };
    const before = data(f);
    await assert.rejects(generateSkillCards(f.s, f.u.id, f.p, '가'.repeat(2001), f.use.id, g));
    assert.deepEqual(data(f), before);
    for (let i = 0; i < 10; i++) f.s.addItem(f.u.id, 'run', '합성 한도', {});
    const count = f.s.generationCount(f.u.id);
    await assert.rejects(run(f, g), CardSkillLimitError);
    assert.equal(f.s.generationCount(f.u.id), count);
    assert.equal(calls, 0);
  } finally {
    f.s.close();
  }
});
test('post-service delivery recheck rejects a changed work after successful fixture result', async () => {
  const f = setup();
  try {
    const out = await run(f, async () => answer(f));
    f.s.save(f.u.id, { ...f.p, caption: '전달 직전 수정' }, f.p.id, 1);
    assert.throws(out.assertCurrent, CardSkillStaleError);
    assert.deepEqual(out.use, f.use);
    assert.equal(f.s.generationCount(f.u.id), 1);
    assert.equal(validateDraft(out.draft).workStatus, 'draft');
  } finally {
    f.s.close();
  }
});

test('late provider failure is replaced by current-scope denial, while its usage stays recorded', async () => {
  const f = setup();
  try {
    let live = true,
      calls = 0;
    await assert.rejects(
      run(
        f,
        async () => {
          calls++;
          live = false;
          throw new GenerationResponseError({
            provider: 'synthetic',
            model: 'fixture',
            cost: null,
            usage: evidence,
          });
        },
        f.u.id,
        f.p,
        f.use.id,
        () => live
      ),
      CardSkillStaleError
    );
    assert.equal(calls, 1);
    const row = f.db
      .prepare("select id from work_items where user_id=? and kind='run'")
      .get(f.u.id) as { id: string };
    assert.deepEqual(usageSettlement(f.s).detail(f.u.id, row.id).layers.usage, evidence);
    assert.deepEqual(f.m.use(f.u.id, f.c.id, f.use.id).use, f.use);
  } finally {
    f.s.close();
  }
});

test('revoked editor run history contains reference only, never customer instruction text', async () => {
  const f = setup();
  try {
    const member = f.s.team.invite(f.u.id, f.ed.email, 'editor', undefined, [f.c.id]);
    f.s.team.respond(f.ed.id, member.id, true, member.version);
    const use = f.m.prepareUse(f.ed.id, f.c.id, f.skill.id, 1, f.p.id, 1);
    await assert.rejects(
      run(
        f,
        async () => {
          const active = f.s.team.overview(f.u.id).members.find(x => x.id === member.id)!;
          f.s.team.update(f.u.id, member.id, 'editor', [], [], active.version);
          return answer(f);
        },
        f.ed.id,
        f.p,
        use.id
      ),
      /NOT_FOUND/
    );
    const row = f.db
      .prepare("select id from work_items where user_id=? and kind='run'")
      .get(f.ed.id) as { id: string };
    const stored = f.s.item(f.ed.id, row.id)!.data.clientSkillUse as Record<string, unknown>;
    assert.equal(stored.id, use.id);
    assert.equal(stored.skillVersion, 1);
    assert.equal('skill' in stored, false);
    assert.ok(!JSON.stringify(stored).includes(fields.template));
  } finally {
    f.s.close();
  }
});
