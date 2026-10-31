'use client';
import { Note } from './note';
import { useEffect, useRef, useState } from 'react';
import type { ImportedMaterial } from '@/lib/cora/strategy-source';
import { readSourceFile, requestSourcePreview, sourceOriginLabel } from '@/lib/cora/source-preview';
type Props = {
  actorId: string;
  clientId: string;
  version: number;
  disabled: boolean;
  inputKey: string;
  onPreview: (v: ImportedMaterial) => void;
};
export function SourceImport({ actorId, clientId, version, disabled, inputKey, onPreview }: Props) {
  const [url, setUrl] = useState(''),
    [busy, setBusy] = useState(false),
    [note, setNote] = useState<{ key: string; text: string } | null>(null);
  const noticeKey = JSON.stringify([actorId, clientId, version, url]),
    key = JSON.stringify([actorId, clientId, version, disabled, inputKey, url]),
    live = useRef({ key, generation: 0, disabled }),
    mounted = useRef(false),
    controller = useRef<AbortController | null>(null);
  if (live.current.key !== key)
    live.current = { key, generation: live.current.generation + 1, disabled };
  else live.current.disabled = disabled;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.abort();
      controller.current = null;
    };
  }, []);
  useEffect(() => {
    controller.current?.abort();
    controller.current = null;
    setBusy(false);
  }, [key]);
  async function preview(value: { url: string } | File) {
    if (disabled || controller.current) return;
    const generation = live.current.generation,
      pending = new AbortController();
    controller.current = pending;
    setBusy(true);
    setNote(null);
    const current = () =>
        mounted.current &&
        !live.current.disabled &&
        live.current.key === key &&
        live.current.generation === generation &&
        controller.current === pending,
      options = { current, signal: pending.signal };
    try {
      const input = 'arrayBuffer' in value ? await readSourceFile(value, options) : value;
      if (!input || !current()) return;
      const v = await requestSourcePreview({ actorId, clientId, version }, input, options);
      if (!v || !current()) return;
      onPreview(v);
      setNote({
        key: noticeKey,
        text:
          sourceOriginLabel(v.origin.kind) +
          ' ' +
          v.text.length.toLocaleString() +
          '자를 가져왔습니다. ' +
          v.warnings.join(' ') +
          ' 아래 원문을 검토하고 자료로 저장하세요. 아직 사실 자료로 저장하지 않았습니다.',
      });
    } catch (e) {
      if (current())
        setNote({
          key: noticeKey,
          text:
            e instanceof Error ? e.message : '파일을 읽지 못했습니다. 원문을 직접 입력해 주세요.',
        });
    } finally {
      if (controller.current === pending) {
        controller.current = null;
        if (mounted.current) setBusy(false);
      }
    }
  }
  return (
    <div>
      <h3>원문 가져오기</h3>
      <Note>
        <p>
          공개 HTTPS 본문, UTF-8 TXT·MD, 텍스트 PDF·DOCX·PPTX(2MB 이내)를 읽습니다. 문서 본문과
          슬라이드 텍스트만 가져옵니다. 계정 로그인·유료 원문·옛 DOC·PPT·스캔 OCR·그림·문서 배치는
          지원하지 않습니다.
        </p>
      </Note>
      <label>
        공개 자료 주소
        <input
          aria-label="가져올 자료 URL"
          maxLength={1000}
          type="url"
          value={url}
          disabled={disabled || busy}
          onChange={e => setUrl(e.target.value)}
        />
      </label>
      <div className="row">
        <button
          disabled={disabled || busy || !url.trim()}
          onClick={() => void preview({ url: url.trim() })}
        >
          {busy ? '자료 읽는 중…' : 'URL 원문 미리보기'}
        </button>
        <label>
          파일 원문 미리보기
          <input
            aria-label="브랜드 자료 파일"
            type="file"
            accept=".txt,.md,.pdf,.docx,.pptx"
            disabled={disabled || busy}
            onChange={e => {
              const input = e.currentTarget,
                file = input.files?.[0];
              input.value = '';
              if (file) void preview(file);
            }}
          />
        </label>
      </div>
      {note?.key === noticeKey && (
        <p role="status" className="notice">
          {note.text}
        </p>
      )}
    </div>
  );
}
