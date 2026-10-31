'use client';
import { Menu, MenuItem } from '@/components/ui/menu';
import { useEffect, useRef, useState } from 'react';
import {
  downloadSavedExport,
  savedExportKey,
  type SavedExportScope,
} from '@/features/library/services/saved-export-download';
import { downloadSavedPng } from '@/features/library/services/saved-png-download';
import { downloadSavedVideo } from '@/features/video';
import { downloadSavedDocument } from '@/features/library/services/saved-document-download';
import { downloadSavedPdf } from '@/features/library/services/saved-pdf-download';
import { SavedImageAssets } from '@/features/brands';
import { SavedFileLibrary } from './saved-file-library';
export function SavedContentExport({
  actorId,
  clientId,
  projectId,
  version,
  blocked = false,
}: SavedExportScope & { blocked?: boolean }) {
  const scope = { actorId, clientId, projectId, version },
    key = savedExportKey(scope);
  const live = useRef({ key, blocked });
  live.current = { key, blocked };
  const controller = useRef<AbortController | null>(null),
    mounted = useRef(false),
    previewUrl = useRef<string | null>(null);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [preview, setPreview] = useState<{ url: string; key: string } | null>(null);
  const clearPreview = () => {
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = null;
    setPreview(null);
  };
  useEffect(() => {
    mounted.current = true;
    setBusy(false);
    setMessage('');
    clearPreview();
    return () => {
      mounted.current = false;
      controller.current?.abort();
      controller.current = null;
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
      previewUrl.current = null;
    };
  }, [key]);
  useEffect(() => {
    if (blocked) {
      controller.current?.abort();
      controller.current = null;
      setBusy(false);
      setMessage('');
      clearPreview();
    }
  }, [blocked]);
  async function download(kind: 'svg' | 'png' | 'first-card' | 'video' | 'pdf' | 'document') {
    if (blocked || controller.current) return;
    const pending = new AbortController();
    controller.current = pending;
    setBusy(true);
    setMessage('');
    clearPreview();
    const current = () =>
      mounted.current &&
      live.current.key === key &&
      !live.current.blocked &&
      controller.current === pending;
    const options = {
      signal: pending.signal,
      current,
      save: (bytes: ArrayBuffer, filename: string) => {
        const url = URL.createObjectURL(
            new Blob([bytes], {
              type:
                kind === 'document'
                  ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
                  : kind === 'pdf'
                    ? 'application/pdf'
                    : kind === 'first-card'
                      ? 'image/png'
                      : 'application/zip',
            })
          ),
          a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
    };
    try {
      const delivered =
        kind === 'document'
          ? await downloadSavedDocument(scope, options)
          : kind === 'pdf'
            ? await downloadSavedPdf(scope, options)
            : kind === 'svg'
              ? await downloadSavedExport(scope, options)
              : kind === 'video'
                ? await downloadSavedVideo(scope, options)
                : await downloadSavedPng(scope, {
                    ...options,
                    output: kind === 'first-card' ? 'first-card' : 'cards',
                    preview: cards => {
                      if (!current()) return;
                      const url = URL.createObjectURL(
                        new Blob([Uint8Array.from(cards[0]).buffer], { type: 'image/png' })
                      );
                      previewUrl.current = url;
                      setPreview({ url, key });
                    },
                  });
      if (current() && delivered)
        setMessage(
          kind === 'first-card'
            ? `저장본 v${version}의 첫 카드 표지 PNG를 브라우저에 전달했습니다. 다운로드 목록에서 사진·글자·배치를 확인하세요.`
            : kind === 'document'
              ? `저장본 v${version}의 편집 문서 DOCX를 브라우저에 전달했습니다. 다운로드 목록에서 문안을 확인하고 수정하세요.`
              : kind === 'pdf'
                ? `저장본 v${version}의 PDF를 브라우저에 전달했습니다. 다운로드 목록에서 모든 페이지를 확인하세요.`
                : `저장본 v${version}의 ${kind === 'svg' ? 'SVG' : kind === 'png' ? 'PNG' : 'MP4·자막'}·캡션 ZIP을 브라우저에 전달했습니다. 다운로드 목록에서 파일을 확인하세요.`
        );
    } catch (e) {
      if (current()) {
        clearPreview();
        setMessage(e instanceof Error ? e.message : '파일을 받지 못했습니다.');
      }
    } finally {
      if (controller.current === pending) {
        controller.current = null;
        if (mounted.current) setBusy(false);
      }
    }
  }
  const label = (text: string) => (busy ? '저장 파일 확인 중…' : text);
  // 여섯 가지 파일은 '내려받기' 메뉴 하나로 접고, 긴 설명은 메뉴 안 '파일 안내'로 둔다.
  return (
    <div className="saved-export" aria-label={`저장본 v${version} 파일`}>
      <Menu label={busy ? '파일 준비 중…' : `내려받기 · v${version}`}>
        <MenuItem
          disabled={blocked || busy}
          onClick={() => void download('png')}
          title={label('카드 이미지 PNG + 캡션')}
          detail="ZIP · 이 브라우저 글꼴로 변환"
        />
        <MenuItem
          disabled={blocked || busy}
          onClick={() => void download('first-card')}
          title={label('첫 카드 표지 PNG')}
          detail="표지 한 장 · 캡션·음원 없음"
        />
        <MenuItem
          disabled={blocked || busy}
          onClick={() => void download('pdf')}
          title={label('PDF 문서')}
          detail="카드마다 한 페이지 · 글자 편집 불가"
        />
        <MenuItem
          disabled={blocked || busy}
          onClick={() => void download('document')}
          title={label('편집 문서 DOCX')}
          detail="제목·본문·캡션을 고칠 수 있는 문서"
        />
        <MenuItem
          disabled={blocked || busy}
          onClick={() => void download('video')}
          title={label('영상 MP4 + 자막')}
          detail="장면 시간·자막을 저장한 경우"
        />
        <MenuItem
          disabled={blocked || busy}
          onClick={() => void download('svg')}
          title={label('벡터 SVG + 캡션')}
          detail="ZIP"
        />
        <details className="cora-menu-help">
          <summary>파일 안내</summary>
          <p>
            저장한 버전만 받습니다. DOCX는 카드 제목·본문·표시 중인 추가 글자·장면 자막·캡션을
            수정할 수 있는 텍스트 문서입니다. 카드 디자인·사진·음원·숨긴 요소·검토 메모는 포함하지
            않습니다. PDF는 카드마다 한 페이지로 만든 이미지 문서이며 글자를 검색하거나 편집할 수
            없습니다. 서버 글꼴로 변환하므로 모든 페이지의 사진·글자·배치를 확인해 주세요. PNG는 이
            브라우저의 글꼴로 변환되므로 모양을 확인해 주세요. 첫 카드 표지 PNG는 저장된 카드 순서의
            첫 장만 같은 비율로 변환하며 캡션·음원은 포함하지 않습니다. 모든 카드의 사진 검사를
            통과한 뒤 전달합니다. MP4는 장면별 시간과 자막을 저장한 콘텐츠에서만 만들며, 저장한
            배경음악이 있으면 그 음원·음량·끝 페이드를 적용하고, 없으면 무음입니다. 자막은 선택
            가능한 트랙과 SRT 파일로 제공합니다. 파일을 받은 뒤 모양과 자막을 확인해 주세요. 게시
            승인과는 별개입니다.
          </p>
        </details>
      </Menu>
      {message && <p role="status">{message}</p>}
      {preview?.key === key && !blocked && (
        <details className="mt-2">
          <summary>첫 PNG 확인 · 저장본 v{version}</summary>
          <img
            src={preview.url}
            alt={`저장본 v${version} 첫 PNG 카드`}
            className="mt-2 h-auto w-full max-w-xs rounded border border-slate-300"
          />
          <p className="text-slate-600">
            첫 카드의 사진·글자·배치를 확인해 주세요. 전체 카드는 PNG·캡션 묶음으로 받을 수
            있습니다.
          </p>
        </details>
      )}
      <details className="saved-library">
        <summary>저장 자료함 · 사진·로고·영상·SVG·PNG</summary>
        <SavedImageAssets scope={scope} blocked={blocked || busy} />
        <SavedFileLibrary scope={scope} blocked={blocked || busy} />
        <SavedFileLibrary scope={{ ...scope, fileKind: 'svg' }} blocked={blocked || busy} />
        <SavedFileLibrary scope={{ ...scope, fileKind: 'png' }} blocked={blocked || busy} />
      </details>
    </div>
  );
}
