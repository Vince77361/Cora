'use client';
// 영상 편집기: 위 막대 + 뷰어(재생) + 속성 패널 + 타임라인. 편집은 브라우저에서 바로 보이고, 서버는 저장과 MP4 만들기에만 쓴다.
import { notify as toast } from '@/lib/notify';
import type { SpeechIssue } from '@/features/video/render/scene-video';
import { RatioCopy } from './ratio-copy';
import { RenderProgressBar } from './render-progress';
import { useEffect, useMemo, useRef, useState } from 'react';
import { reviewVideo } from '@/features/video/utils/review';
import { SHORT_MAX_SECONDS, type VideoDoc } from '@/features/video/utils/scene-doc';
import {
  splitScene,
  cutAtPlayhead,
  emptyHistory,
  recordEdit,
  undoEdit,
  redoEdit,
} from '@/features/video/utils/editing';
import { totalSeconds, locate, sceneStarts, scenePeek } from '@/features/video/utils/playback';
import {
  appendScene,
  duplicateScene,
  removeScene,
  removeCaption,
  addLayer,
  removeLayer,
  duplicateLayer,
  updateLayer,
  layerIndex,
} from '@/features/video/utils/timeline';
import type { SceneLayer } from '@/features/video/utils/scene-doc';
import { resizeImage } from '@/features/video/utils/upload';
import { DEFAULT_EXPORT, type ExportSettings } from '@/features/video/utils/export-settings';
import { Menu } from '@/components/ui/menu';
import { ExportControl } from '../pro-controls';
import { api } from '../app';
import { useClock, useTime, usePlaying, timecode, type Clock } from './clock';
import { useLayers, stripDoc } from './use-layers';
import type { AiEditProposal } from '@/features/video/services/ai-edit';
import type { AiReviewResult } from '@/features/video/services/ai-review';
import { Viewer } from './viewer';
import { Timeline } from './timeline';
import { Inspector } from './inspector';
import { Drawer, type DrawerKind } from './drawers';
import type { AudioItem, OpenDoc, Render, Selection } from './types';
import { FRAME_TEXT_DEFAULT } from '@/features/video/utils/frame-colors';

const changes = (a: VideoDoc, b: VideoDoc) => {
  let n = 0;
  if (JSON.stringify({ ...a, scenes: [] }) !== JSON.stringify({ ...b, scenes: [] })) n++;
  const len = Math.max(a.scenes.length, b.scenes.length);
  for (let i = 0; i < len; i++)
    if (JSON.stringify(a.scenes[i]) !== JSON.stringify(b.scenes[i])) n++;
  return n;
};
const newId = (prefix = 'scene') => prefix + '-' + Math.random().toString(36).slice(2, 8);
const typing = (t: EventTarget | null) => {
  const e = t as HTMLElement | null;
  return (
    !!e &&
    (e.tagName === 'INPUT' ||
      e.tagName === 'TEXTAREA' ||
      e.tagName === 'SELECT' ||
      e.isContentEditable)
  );
};

function Transport({ clock, doc }: { clock: Clock; doc: VideoDoc }) {
  const t = useTime(clock),
    playing = usePlaying(clock),
    total = totalSeconds(doc.scenes),
    starts = sceneStarts(doc.scenes);
  const jump = (d: number) => {
    const { index } = locate(doc.scenes, t),
      cur = starts[index];
    const to =
      d < 0
        ? t - cur > 0.3
          ? cur
          : starts[Math.max(0, index - 1)]
        : starts[Math.min(doc.scenes.length - 1, index + 1)];
    clock.seek(to);
  };
  return (
    <div className="nle-transport">
      <button
        type="button"
        className="nle-tBtn"
        aria-label="처음으로"
        onClick={() => clock.seek(0)}
      >
        ⏮
      </button>
      <button type="button" className="nle-tBtn" aria-label="이전 장면" onClick={() => jump(-1)}>
        ◀︎
      </button>
      <button
        type="button"
        className={`nle-tBtn nle-play`}
        aria-label={playing ? '일시 정지' : '재생'}
        onClick={clock.toggle}
      >
        {playing ? '❚❚' : '▶'}
      </button>
      <button type="button" className="nle-tBtn" aria-label="다음 장면" onClick={() => jump(1)}>
        ▶︎
      </button>
      <button
        type="button"
        className="nle-tBtn"
        aria-label="끝으로"
        onClick={() => clock.seek(total)}
      >
        ⏭
      </button>
      <span className="nle-time">
        <b>{timecode(t)}</b> / {timecode(total)}
      </span>
    </div>
  );
}

export function NleEditor({
  open,
  audio,
  onChanged,
  onClose,
}: {
  open: OpenDoc;
  audio: AudioItem[];
  onChanged: () => Promise<void> | void;
  onClose: () => void;
}) {
  const [err, onError] = useState('');
  const [doc, setDocRaw] = useState<VideoDoc>(open.doc),
    [sel, setSelRaw] = useState<Selection>({ kind: 'doc' }),
    [busy, setBusy] = useState(''),
    [notice, setNotice] = useState('');
  const [speech, setSpeech] = useState<SpeechIssue[]>([]);
  const [title, setTitle] = useState(open.meta.title),
    [exp, setExp] = useState<ExportSettings>(DEFAULT_EXPORT),
    [drawer, setDrawer] = useState<DrawerKind | null>(null);
  // 실행 취소: 0.8초 안에 이어진 편집(끌기·입력)은 한 단계다. 저장본이 바뀌면(저장·되돌리기) 기록을 새로 시작한다.
  const [history, setHistory] = useState(emptyHistory),
    lastEdit = useRef(0);
  const clock = useClock(),
    total = totalSeconds(doc.scenes),
    { layers, errors, error: layerError } = useLayers(doc);
  useEffect(() => {
    clock.setTotal(total);
  }, [clock, total]);
  const version = useRef(open.meta.version);
  useEffect(() => {
    if (open.meta.version !== version.current) {
      version.current = open.meta.version;
      setDocRaw(open.doc);
      setHistory(emptyHistory());
      setTitle(open.meta.title);
    }
  }, [open]);
  const setSel = (x: Selection) => setSelRaw(x);
  const setDoc = (next: VideoDoc) => {
    const now = Date.now();
    if (now - lastEdit.current > 800) setHistory(h => recordEdit(h, doc));
    lastEdit.current = now;
    setDocRaw(next);
  };
  const clampSel = (d: VideoDoc) =>
    setSelRaw(x =>
      x.kind === 'scene' && !d.scenes[x.i]
        ? { kind: 'doc' }
        : x.kind === 'caption' && !d.scenes[x.i]?.captions[x.k]
          ? { kind: 'doc' }
          : x.kind === 'layer' && (!d.scenes[x.i] || layerIndex(d.scenes[x.i], x.id) < 0)
            ? { kind: 'doc' }
            : x.kind === 'voice' && !d.scenes[x.i]
              ? { kind: 'doc' }
              : x
    );
  const undo = () => {
    const r = undoEdit(history, doc);
    if (!r) return;
    setHistory(r.history);
    setDocRaw(r.doc);
    lastEdit.current = 0;
    clampSel(r.doc);
  };
  const redo = () => {
    const r = redoEdit(history, doc);
    if (!r) return;
    setHistory(r.history);
    setDocRaw(r.doc);
    lastEdit.current = 0;
    clampSel(r.doc);
  };
  const dirty = changes(open.doc, doc);
  // 속성 패널에서 고칠 때 재생 위치가 그 장면 밖이면(또는 글자가 아직 나타나기 전이면) 고친 것이 보이는 곳으로 옮긴다.
  const editDoc = (next: VideoDoc) => {
    setDoc(next);
    if (
      clock.playing() ||
      sel.kind === 'doc' ||
      sel.kind === 'music' ||
      sel.kind === 'ai' ||
      sel.kind === 'review' ||
      sel.kind === 'thumb' ||
      !next.scenes[sel.i]
    )
      return;
    const st = sceneStarts(next.scenes)[sel.i],
      t = clock.time();
    if (sel.kind === 'caption') {
      const c = next.scenes[sel.i].captions[sel.k];
      if (c && (t < st + c.start || t > st + c.end)) clock.seek(st + (c.start + c.end) / 2);
    } else if (sel.kind === 'layer') {
      const l = next.scenes[sel.i].layers?.[layerIndex(next.scenes[sel.i], sel.id)];
      if (l && (t < st + l.start || t > st + l.end))
        clock.seek(st + Math.min(l.end - 0.05, l.start + 0.45));
    } else if (t < st + 0.75 || t >= st + next.scenes[sel.i].seconds)
      clock.seek(scenePeek(next.scenes, sel.i));
  };
  const notify = (m: string) => {
    setNotice(m);
  };
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(''), 5000);
    return () => clearTimeout(t);
  }, [notice]);
  async function act(label: string, f: () => Promise<void>) {
    setBusy(label);
    onError('');
    try {
      await f();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy('');
    }
  }
  const post = (data: Record<string, unknown>) =>
    api<Record<string, unknown>>('/api/cora/video-editor', { id: open.meta.id, ...data });
  const fileUrl = (r: Render, kind: 'mp4' | 'srt' | 'manifest' | 'gif', inline = false) =>
    `/api/cora/video-editor?id=${encodeURIComponent(open.meta.id)}&render=${r.id}&file=${kind}${inline ? '&inline=1' : ''}`;
  const save = async () => {
    const v = (await post({
      action: 'save',
      expectedVersion: open.meta.version,
      doc,
      note: '편집',
    })) as { doc: OpenDoc };
    return v.doc.meta.version;
  };
  const doSave = () =>
    act('save', async () => {
      await save();
      await onChanged();
      toast.success('저장했습니다.');
    });
  const copyRatio = (ratio: VideoDoc['ratio']) =>
    act('ratio', async () => {
      clock.pause();
      const v = dirty ? await save() : open.meta.version;
      const r = (await post({ action: 'copy-ratio', version: v, ratio })) as {
        doc?: { meta: { id: string } };
      };
      const q = new URLSearchParams(window.location.search);
      q.set('id', r.doc!.meta.id);
      q.delete('new');
      window.location.href = '/video?' + q.toString();
    });
  const makeMp4 = () =>
    act('final', async () => {
      clock.pause();
      const v = dirty ? await save() : open.meta.version;
      const r = (await post({
        action: 'render',
        version: v,
        kind: 'final',
        confirm: true,
        export: exp,
      })) as { speechIssues?: SpeechIssue[] };
      await onChanged();
      setSpeech(r.speechIssues ?? []);
      notify(
        r.speechIssues?.length
          ? `MP4를 만들었어요. 발음이 원고와 다를 수 있는 문장이 ${r.speechIssues.length}개 있어요(아래 확인).`
          : 'MP4를 만들었습니다. ‘MP4 내보내기’에서 받을 수 있어요.'
      );
    });

  // 편집 도구(타임라인 위 버튼·단축키가 같이 쓴다)
  const split = () => {
    const { index, local } = locate(doc.scenes, clock.time());
    try {
      setDoc(splitScene(doc, index, local, newId()));
      setSel({ kind: 'scene', i: index + 1 });
      notify(`${index + 1}번 장면을 ${Math.round(local * 10) / 10}초에서 나눴습니다.`);
    } catch (e) {
      notify((e as Error).message);
    }
  };
  // Q·W: 재생 위치 앞/뒤를 잘라 내고 붙인다. 앞을 자르면 재생 위치는 잘린 자리(남은 부분의 처음)로 간다.
  const cut = (side: 'before' | 'after') => {
    clock.pause();
    const { index, local } = locate(doc.scenes, clock.time());
    try {
      const next = cutAtPlayhead(doc, index, local, side, newId());
      setDoc(next);
      setSel({ kind: 'scene', i: index });
      clock.seek(
        sceneStarts(next.scenes)[index] +
          (side === 'before' ? 0 : Math.max(0, next.scenes[index].seconds - 0.05))
      );
      notify(
        `${index + 1}번 장면 ${side === 'before' ? '앞' : '뒤'}부분을 잘라 냈어요. ⌘Z로 되돌릴 수 있어요.`
      );
    } catch (e) {
      notify((e as Error).message);
    }
  };
  const remove = () => {
    if (sel.kind === 'caption') {
      setDoc(removeCaption(doc, sel.i, sel.k));
      setSel({ kind: 'scene', i: sel.i });
    } else if (sel.kind === 'scene') {
      const r = removeScene(doc, sel.i);
      if (!r)
        return notify(
          doc.format === 'short'
            ? '숏폼은 장면이 2개 이상이어야 해요.'
            : '마지막 장면은 지울 수 없어요.'
        );
      setDoc(r);
      setSel({ kind: 'doc' });
    } else if (sel.kind === 'music' && doc.bgm) {
      const next = { ...doc };
      delete next.bgm;
      setDoc(next);
    } else if (sel.kind === 'layer') {
      setDoc(removeLayer(doc, sel.i, sel.id));
      setSel({ kind: 'scene', i: sel.i });
    } else if (sel.kind === 'voice' && doc.scenes[sel.i]) {
      // 음성 블록 지우기: 낭독·녹음·장면 목소리를 뺀다(자막과 장면은 그대로).
      const sc = { ...doc.scenes[sel.i], narration: '' };
      delete sc.voiceTake;
      delete sc.voice;
      setDoc({ ...doc, scenes: doc.scenes.map((x, k) => (k === sel.i ? sc : x)) });
    }
  };
  const duplicate = () => {
    if (sel.kind === 'layer') {
      const id = newId('el'),
        r = duplicateLayer(doc, sel.i, sel.id, id);
      if (!r) return notify('요소는 장면마다 10개까지예요.');
      setDoc(r);
      setSel({ kind: 'layer', i: sel.i, id });
      return;
    }
    if (sel.kind !== 'scene') return;
    const r = duplicateScene(doc, sel.i, newId());
    if (!r) return notify('장면은 20개까지예요.');
    setDoc(r);
    setSel({ kind: 'scene', i: sel.i + 1 });
  };
  // 요소 더하기: 재생 위치의 장면에, 장면 전체 시간으로. 화면 크기 기준 비율로 놓는다.
  const W = layers.find(Boolean)?.width ?? 1080,
    H = layers.find(Boolean)?.height ?? 1920,
    u = Math.min(W, H);
  const place = (layer: SceneLayer) => {
    clock.pause();
    const { index } = locate(doc.scenes, clock.time()),
      sc = doc.scenes[index];
    const r = addLayer(doc, index, { ...layer, start: 0, end: sc.seconds });
    if (!r) return notify('요소는 장면마다 10개까지예요.');
    setDoc(r);
    setSel({ kind: 'layer', i: index, id: layer.id });
    const st = sceneStarts(doc.scenes)[index];
    if (clock.time() < st + 0.45) clock.seek(Math.min(st + 0.45, st + sc.seconds - 0.05));
  };
  const addText = (preset: 'title' | 'body' | 'label') => {
    const base = {
      id: newId('el'),
      kind: 'text' as const,
      start: 0,
      end: 1,
      anim: 'fade' as const,
      weight: 700 as const,
      color: FRAME_TEXT_DEFAULT,
      align: 'center' as const,
      letterSpacing: 0,
    };
    if (preset === 'title')
      place({
        ...base,
        text: '제목을 입력하세요',
        size: Math.round(u * 0.083),
        x: 0.08,
        y: 0.42,
        w: 0.84,
        lineHeight: 1.2,
        letterSpacing: -2,
      });
    else if (preset === 'body')
      place({
        ...base,
        text: '본문을 입력하세요',
        size: Math.round(u * 0.04),
        weight: 400,
        x: 0.1,
        y: 0.55,
        w: 0.8,
        lineHeight: 1.5,
      });
    else
      place({
        ...base,
        text: '강조 라벨',
        size: Math.round(u * 0.035),
        bg: doc.accent,
        anim: 'rise',
        x: 0.25,
        y: 0.32,
        w: 0.5,
        lineHeight: 1.3,
      });
  };
  const addImage = async (f: File) => {
    try {
      const src = await resizeImage(f),
        img = new Image();
      img.src = src;
      await img.decode();
      const w = 0.5,
        h = Math.min(0.6, (w * W * (img.naturalHeight / img.naturalWidth)) / H);
      place({
        id: newId('el'),
        kind: 'image',
        src,
        start: 0,
        end: 1,
        x: (1 - w) / 2,
        y: (1 - h) / 2,
        w,
        h,
        radius: 0.06,
        anim: 'fade',
      });
    } catch (e) {
      onError((e as Error).message);
    }
  };
  // 고른 요소를 방향키로 1px(Shift 10px) 옮긴다.
  const nudge = (dx: number, dy: number) => {
    if (sel.kind !== 'layer') return false;
    const l = doc.scenes[sel.i]?.layers?.[layerIndex(doc.scenes[sel.i], sel.id)];
    if (!l) return false;
    setDoc(
      updateLayer(doc, sel.i, sel.id, {
        x: Math.round((l.x + dx / W) * 10000) / 10000,
        y: Math.round((l.y + dy / H) * 10000) / 10000,
      })
    );
    return true;
  };
  const add = () => {
    const r = appendScene(doc, newId());
    if (!r) return notify('장면은 20개까지예요.');
    setDoc(r);
    setSel({ kind: 'scene', i: r.scenes.length - 1 });
    clock.seek(totalSeconds(doc.scenes));
  };

  const keys = useRef({ undo, redo, split, cut, remove, doSave, dirty, busy, nudge, duplicate });
  keys.current = { undo, redo, split, cut, remove, doSave, dirty, busy, nudge, duplicate };
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const k = keys.current,
        mod = e.metaKey || e.ctrlKey,
        key = e.key.toLowerCase();
      if (mod && key === 's') {
        e.preventDefault();
        if (k.dirty && !k.busy) void k.doSave();
        return;
      }
      if (typing(e.target)) return;
      if (mod && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) k.redo();
        else k.undo();
        return;
      }
      if (mod && key === 'y') {
        e.preventDefault();
        k.redo();
        return;
      }
      if (mod && key === 'd') {
        e.preventDefault();
        k.duplicate();
        return;
      }
      if (!mod && e.key.startsWith('Arrow')) {
        const step = e.shiftKey ? 10 : 1,
          dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0,
          dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        if (k.nudge(dx, dy)) {
          e.preventDefault();
          return;
        }
      }
      if (mod || e.altKey) return;
      if (e.key === ' ') {
        e.preventDefault();
        clock.toggle();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        clock.pause();
        clock.seek(clock.time() + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : 1 / 30));
      } else if (e.key === 'Home') {
        e.preventDefault();
        clock.seek(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        clock.seek(Infinity);
      } else if (key === 's') {
        e.preventDefault();
        k.split();
      } else if (key === 'q') {
        e.preventDefault();
        k.cut('before');
      } else if (key === 'w') {
        e.preventDefault();
        k.cut('after');
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        k.remove();
      } else if (e.key === 'Escape') setSelRaw({ kind: 'doc' });
    };
    // 버튼에 초점이 있을 때 Space가 그 버튼을 누르지 않게 한다(재생·정지만).
    const up = (e: KeyboardEvent) => {
      if (e.key === ' ' && !typing(e.target)) e.preventDefault();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [clock]);
  useEffect(() => {
    const on = (e: BeforeUnloadEvent) => {
      if (changes(open.doc, doc)) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', on);
    return () => window.removeEventListener('beforeunload', on);
  }, [open.doc, doc]);

  // 검수의 '꼭 고칠 것' 수(밝기 없이 세는 빠른 검사).
  const reviewMust = useMemo(() => reviewVideo(doc).filter(f => f.level === 'must').length, [doc]);
  const latestFinal = open.renders.find(r => r.kind === 'final' && !r.stale);
  const status =
    busy === 'final'
      ? 'MP4 만드는 중…'
      : busy === 'save'
        ? '저장 중…'
        : dirty
          ? `저장 안 됨 · 변경 ${dirty}곳`
          : `저장됨 · v${open.meta.version}`;
  return (
    <div className="nle-root">
      <header className="nle-top">
        <button
          type="button"
          className="nle-backLink"
          onClick={() => {
            if (!dirty || window.confirm('저장하지 않은 변경이 있습니다. 목록으로 갈까요?'))
              onClose();
          }}
        >
          ‹ 내 영상
        </button>
        <input
          className="nle-title"
          aria-label="영상 제목"
          value={title}
          maxLength={80}
          onChange={e => setTitle(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
          onBlur={() =>
            title.trim() &&
            title !== open.meta.title &&
            act('rename', async () => {
              await post({ action: 'rename', title });
              await onChanged();
            })
          }
        />
        <span className="nle-status" data-dirty={dirty > 0 || undefined} role="status">
          {status}
        </span>
        {doc.format === 'short' && (
          <span
            className="nle-status"
            data-dirty={total > SHORT_MAX_SECONDS || undefined}
            title="숏폼은 1분까지"
          >
            숏폼 · {Math.round(total)}/{SHORT_MAX_SECONDS}초
            {total > SHORT_MAX_SECONDS && (
              <>
                {' '}
                ·{' '}
                <button
                  type="button"
                  className="nle-btn"
                  onClick={() => setDoc({ ...doc, format: undefined })}
                >
                  일반 영상(롱폼)으로 바꾸기
                </button>
              </>
            )}
          </span>
        )}
        <span className="nle-spacer" />
        <button
          type="button"
          className="nle-btn"
          aria-pressed={sel.kind === 'thumb'}
          title="영상과 따로 쓰는 표지 사진(결과 카드·릴스 표지)"
          onClick={() => setSel(sel.kind === 'thumb' ? { kind: 'doc' } : { kind: 'thumb' })}
        >
          썸네일
        </button>
        <button
          type="button"
          className="nle-btn"
          aria-pressed={sel.kind === 'review'}
          title="첫 1~2초·이음·자막·소리를 검사하고 고쳐요"
          onClick={() => setSel(sel.kind === 'review' ? { kind: 'doc' } : { kind: 'review' })}
        >
          ✓ 검수{reviewMust > 0 && <b className="nle-danger"> {reviewMust}</b>}
        </button>
        <button
          type="button"
          className="nle-aiBtn"
          aria-pressed={sel.kind === 'ai'}
          onClick={() => setSel(sel.kind === 'ai' ? { kind: 'doc' } : { kind: 'ai' })}
        >
          ✦ AI로 수정
        </button>
        <button
          type="button"
          className="nle-iconBtn"
          aria-label="실행 취소"
          title="실행 취소 (⌘Z)"
          disabled={!history.past.length}
          onClick={undo}
        >
          ↶
        </button>
        <button
          type="button"
          className="nle-iconBtn"
          aria-label="다시 실행"
          title="다시 실행 (⌘⇧Z)"
          disabled={!history.future.length}
          onClick={redo}
        >
          ↷
        </button>
        <Menu align="end" label="더보기" className="nle-more">
          <button type="button" onClick={() => setDrawer('files')}>
            <span>내보낸 파일·미리 렌더</span>
          </button>
          <button type="button" onClick={() => setDrawer('versions')}>
            <span>저장본 기록</span>
          </button>
          <button type="button" onClick={() => setDrawer('facts')}>
            <span>브랜드 자료와 대조</span>
          </button>
          {open.meta.handoff && (
            <button type="button" onClick={() => setDrawer('submit')}>
              <span>결과함에 제출</span>
            </button>
          )}
        </Menu>
        <button type="button" className="nle-btn" disabled={!dirty || !!busy} onClick={doSave}>
          저장
        </button>
        <Menu align="end" label="MP4 내보내기" className="nle-export">
          <div className="nle-exportBody">
            <ExportControl value={exp} seconds={total} onChange={setExp} />
            <button
              type="button"
              className={`nle-btn nle-primary`}
              disabled={!!busy}
              onClick={makeMp4}
            >
              {busy === 'final' ? 'MP4 만드는 중…' : dirty ? '저장하고 MP4 만들기' : 'MP4 만들기'}
            </button>
            <p className="nle-note">
              약 {total}초 · 음성·음악·효과음이 들어간 최종 파일을 서버에서 만듭니다.
            </p>
            {latestFinal && (
              <a className="nle-btn" href={fileUrl(latestFinal, 'mp4')}>
                MP4 받기 (v{latestFinal.version})
              </a>
            )}
            <RatioCopy ratio={doc.ratio} busy={busy} dirty={dirty} onCopy={copyRatio} />
          </div>
        </Menu>
      </header>
      <RenderProgressBar
        docId={open.meta.id}
        active={busy === 'final' || busy === 'preview'}
        label={busy === 'final' ? 'MP4 만드는 중' : '미리 보기 렌더 중'}
      />
      {notice && (
        <p className="nle-toast" role="status">
          {notice}
        </p>
      )}
      {speech.length > 0 && (
        <div className="nle-toast" role="status" style={{ display: 'grid', gap: 4, maxWidth: 560 }}>
          <b>
            발음 확인 필요 {speech.length}문장 · 받아 적은 말이 원고와 90% 넘게 맞지
            않았어요(3번까지 다시 만든 뒤 가장 나은 것을 썼어요)
          </b>
          {speech.slice(0, 5).map((x, k) => (
            <small key={k}>
              {typeof x.scene === 'number' ? `${x.scene + 1}번 장면 · ` : ''}&ldquo;{x.sentence}
              &rdquo; → 들린 말 &ldquo;{x.heard}&rdquo; ({Math.round(x.match * 100)}%)
            </small>
          ))}
          <small>
            숫자·영어 이름이면 &lsquo;영상 전체 설정 → 발음&rsquo;에 읽기를 적고 다시 만들어 보세요.
          </small>
          <button type="button" aria-label="발음 확인 닫기" onClick={() => setSpeech([])}>
            닫기
          </button>
        </div>
      )}
      {err && (
        <p className={`nle-toast nle-toastErr`} role="alert">
          {err}
          <button type="button" aria-label="오류 닫기" onClick={() => onError('')}>
            ✕
          </button>
        </p>
      )}
      <div className="nle-main">
        <section className="nle-stage" aria-label="뷰어">
          <div className="nle-canvasBar" role="toolbar" aria-label="요소 더하기">
            <Menu label={<>＋ 텍스트</>} className="nle-addMenu">
              <div className="nle-presetList">
                <button type="button" onClick={() => addText('title')}>
                  <b>제목</b>
                  <small>크고 굵은 글</small>
                </button>
                <button type="button" onClick={() => addText('body')}>
                  <b>본문</b>
                  <small>보통 굵기 설명 글</small>
                </button>
                <button type="button" onClick={() => addText('label')}>
                  <b>강조 라벨</b>
                  <small>브랜드색 상자, 떠오름</small>
                </button>
              </div>
            </Menu>
            <label>
              ＋ 이미지
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={e => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void addImage(f);
                }}
              />
            </label>
            <span className="nle-hint">
              요소를 눌러 고르고 끌어서 옮기세요 · 두 번 누르면 글 고치기
            </span>
          </div>
          <Viewer
            doc={doc}
            layers={layers}
            errors={errors}
            clock={clock}
            audio={audio}
            sel={sel}
            setSel={setSel}
            setDoc={setDoc}
          />
          {layerError && (
            <p className="nle-viewerError" role="alert">
              {layerError}
            </p>
          )}
          <Transport clock={clock} doc={doc} />
        </section>
        <aside className="nle-inspector" aria-label="속성">
          <Inspector
            doc={doc}
            setDoc={editDoc}
            videoTitle={open.meta.title}
            thumbnailImage={async (t, width) =>
              (await post({ action: 'thumbnail', thumbnail: t, ...(width ? { width } : {}) }))
                .image as string
            }
            sel={sel}
            setSel={setSel}
            audio={audio}
            notify={notify}
            onError={onError}
            sceneLayers={layers}
            newId={newId}
            aiEdit={async (scope, instruction) =>
              (await post({
                action: 'ai-edit',
                doc: stripDoc(doc),
                scope,
                instruction,
              })) as unknown as { proposal: AiEditProposal; usage: { used: number; limit: number } }
            }
            currentScene={() =>
              sel.kind === 'scene' ||
              sel.kind === 'voice' ||
              sel.kind === 'caption' ||
              sel.kind === 'layer' ||
              sel.kind === 'text'
                ? sel.i
                : locate(doc.scenes, clock.time()).index
            }
            voiceSample={async (v, text) =>
              (await post({ action: 'voice-sample', voice: v, ...(text ? { text } : {}) }))
                .sample as {
                text: string;
                voice: string;
                audio: string;
              }
            }
            aiReview={async d =>
              (await post({
                action: 'ai-review',
                doc: stripDoc(d),
              })) as unknown as AiReviewResult & { usage: { used: number; limit: number } }
            }
          />
        </aside>
      </div>
      <Timeline
        doc={doc}
        setDoc={setDoc}
        sel={sel}
        setSel={setSel}
        clock={clock}
        notify={notify}
        tools={
          <span className="nle-tlActions">
            <button type="button" onClick={split} title="재생 위치에서 나누기 (S)">
              나누기
            </button>
            <button
              type="button"
              onClick={() => cut('before')}
              title="재생 위치 앞부분 잘라 내기 (Q)"
            >
              앞 자르기
            </button>
            <button
              type="button"
              onClick={() => cut('after')}
              title="재생 위치 뒷부분 잘라 내기 (W)"
            >
              뒤 자르기
            </button>
            <button
              type="button"
              disabled={sel.kind !== 'scene' && sel.kind !== 'layer'}
              onClick={duplicate}
            >
              복제
            </button>
            <button
              type="button"
              disabled={sel.kind === 'doc' || (sel.kind === 'music' && !doc.bgm)}
              onClick={remove}
              title="지우기 (Delete)"
            >
              삭제
            </button>
            <button type="button" onClick={add}>
              + 장면
            </button>
          </span>
        }
      />
      {drawer && (
        <Drawer
          kind={drawer}
          open={open}
          dirty={dirty}
          busy={busy}
          onClose={() => setDrawer(null)}
          act={act}
          post={post}
          fileUrl={fileUrl}
          onChanged={onChanged}
          onPickScene={i => {
            if (!doc.scenes[i]) return;
            setSel({ kind: 'scene', i });
            clock.seek(scenePeek(doc.scenes, i));
            setDrawer(null);
          }}
        />
      )}
    </div>
  );
}
