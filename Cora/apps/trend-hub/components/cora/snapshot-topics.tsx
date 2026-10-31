'use client';
import { Note } from './note';
import {
  applyPostTopicNotes,
  setPostTopicNote,
  type PostTopicNote,
} from '@/lib/cora/post-topic-notes';
import type { AccountSnapshot } from '@/lib/cora/strategy-model';
export function SnapshotTopics({
  snapshot,
  notes,
  disabled,
  onChange,
  onNotesChange,
}: {
  snapshot: AccountSnapshot;
  notes?: PostTopicNote[];
  disabled: boolean;
  onChange: (value: AccountSnapshot) => void;
  onNotesChange: (notes: PostTopicNote[]) => void;
}) {
  const viewed = applyPostTopicNotes(snapshot, notes);
  return (
    <section aria-label="게시물 주제 기록">
      <h2>게시물 주제 직접 기록</h2>
      <p>
        현재 진단 대상의 원문을 보고 주제를 한 줄로 적으세요. 각 게시물에 하나의 태그를 쓰며
        비워두면 미분류입니다. 계정 전체 주제·수치·형식은 바꾸지 않습니다.
      </p>
      <Note>
        <p>
          입력한 뒤 아래의 ‘운영 초안 저장’을 눌러야 진단·보고서에 반영됩니다. 기존 확정 방향과 제작
          결과는 자동 변경하지 않습니다.
        </p>
      </Note>
      {snapshot.source === 'official_api' && (
        <p>
          공식 API 원본은 그대로 보존합니다. 주제는 사람이 적은 별도 메모이며 API 응답·자동 분류가
          아닙니다. 다른 관측 시각의 자료로 자동 복사하지 않습니다.
        </p>
      )}
      <details>
        <summary>주제 입력할 게시물 ({snapshot.posts.length}개)</summary>
        {viewed.posts.map(post => (
          <div className="bubble" key={post.id}>
            <a href={post.url} target="_blank" rel="noreferrer">
              {post.format} · {post.publishedAt} · 원문 확인 ↗
            </a>
            <label>
              게시물 {post.id} 주제
              <input
                aria-label={'게시물 ' + post.id + ' 주제'}
                maxLength={80}
                value={post.topic ?? ''}
                disabled={disabled}
                onChange={e =>
                  snapshot.source === 'official_api'
                    ? onNotesChange(setPostTopicNote(notes, snapshot, post.id, e.target.value))
                    : onChange({
                        ...snapshot,
                        posts: snapshot.posts.map(p =>
                          p.id === post.id ? { ...p, topic: e.target.value } : p
                        ),
                      })
                }
              />
            </label>
          </div>
        ))}
      </details>
    </section>
  );
}
