// D82 계정 미연결 초안도 주 달력의 마감 요일에 보이고, 메모만 있고 게시 동작은 없다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weekCalendar } from '@/features/planning/services/weekly-model';
test('마감일을 정한 초안 3개가 그 요일 칸에 놓인다', () => {
  const cal = weekCalendar('2026-10-19', [
    { id: 'a', deadline: '2026-10-20' },
    { id: 'b', deadline: '2026-10-22' },
    { id: 'c', deadline: '2026-10-22' },
    { id: 'd', deadline: '' },
  ]);
  assert.deepEqual(
    cal.map(d => d.label),
    ['월', '화', '수', '목', '금', '토', '일']
  );
  assert.deepEqual(
    cal.map(d => d.items.map(x => x.id)),
    [[], ['a'], [], ['b', 'c'], [], [], []]
  );
  assert.equal(cal[6].day, '2026-10-25');
});
