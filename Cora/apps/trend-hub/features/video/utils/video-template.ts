// 영상 템플릿 스키마, 검증, 장면 초안 만들기(브라우저에서도 쓴다).
/**
 * D91 영상 템플릿 스키마. 템플릿은 입력 칸, 반복 그룹, 장면 명세를 나열하고, 장면 글은
 * {{key}} 자리표시자로 입력을 가리킨다. 검증이 엄격해서 빠진 부분이 있는 템플릿 JSON은 거절한다.
 */
export type FieldType = 'text' | 'longtext' | 'color' | 'image' | 'choice';
export interface TemplateField {
  key: string;
  type: FieldType;
  label: string;
  required: boolean;
  default?: string;
  maxChars?: number;
  options?: string[];
}
export interface RepeatGroup {
  key: string;
  label: string;
  min: number;
  max: number;
  default: number;
  fields: TemplateField[];
}
export type SceneMotion = 'none' | 'fade' | 'slide' | 'zoom';
export interface SceneSpec {
  id: string;
  repeat?: string;
  seconds: number | 'voice';
  headline?: string;
  body?: string;
  image?: string;
  background?: string;
  caption?: string;
  narration?: string;
  motion: SceneMotion;
}
export type CaptionPreset = 'basic' | 'yellow' | 'brand-box' | 'top-small' | 'outline';
export interface VideoTemplate {
  id: string;
  name: string;
  kind: 'carousel' | 'slideshow' | 'narrated';
  ratio: '4:5' | '1:1' | '9:16' | '16:9';
  description: string;
  fields: TemplateField[];
  repeatGroups: RepeatGroup[];
  scenes: SceneSpec[];
  captionStyle: CaptionPreset;
  voice: boolean;
  transition: 'cut' | 'fade';
}
export interface FilledScene {
  id: string;
  headline: string;
  body: string;
  image?: string;
  background?: string;
  caption: string;
  narration: string;
  motion: SceneMotion;
  seconds: number | 'voice';
}

const FIELD_TYPES: FieldType[] = ['text', 'longtext', 'color', 'image', 'choice'];
const MOTIONS: SceneMotion[] = ['none', 'fade', 'slide', 'zoom'];
const PRESETS: CaptionPreset[] = ['basic', 'yellow', 'brand-box', 'top-small', 'outline'];
const KEY = /^[a-zA-Z][a-zA-Z0-9]{0,39}$/,
  ID = /^[a-z0-9][a-z0-9-]{1,59}$/,
  HEX = /^#[0-9a-fA-F]{6}$/;
const TEXT_SLOTS = ['headline', 'body', 'image', 'background', 'caption', 'narration'] as const;
const PLACEHOLDER = /\{\{([^{}]*)\}\}/g;
/** 음성 길이에 맞춰지는 장면은 정해진 길이가 없어, 카드 요약은 장면마다 이 초수를 가정한다. */
export const VOICE_SCENE_ESTIMATE = 5;
export const MAX_SCENES = 20;

const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max: number, label: string) => {
  if (typeof v !== 'string' || !v.trim() || v.length > max || /[\u0000-\u001f]/.test(v))
    throw new Error(`${label}을 확인해 주세요.`);
  return v;
};
const int = (v: unknown, lo: number, hi: number, label: string) => {
  if (!Number.isInteger(v) || (v as number) < lo || (v as number) > hi)
    throw new Error(`${label}은 ${lo}~${hi} 정수여야 합니다.`);
  return v as number;
};

function field(v: unknown, where: string): TemplateField {
  if (!record(v)) throw new Error(`${where} 필드 형식을 확인해 주세요.`);
  if (typeof v.key !== 'string' || !KEY.test(v.key))
    throw new Error(`${where} 필드 키를 확인해 주세요.`);
  if (!FIELD_TYPES.includes(v.type as FieldType))
    throw new Error(`${where} 필드 ${v.key}의 종류를 확인해 주세요.`);
  if (typeof v.label !== 'string' || !v.label.trim() || v.label.length > 40)
    throw new Error(`${where} 필드 ${v.key}의 이름을 확인해 주세요.`);
  if (typeof v.required !== 'boolean')
    throw new Error(`${where} 필드 ${v.key}의 필수 여부를 확인해 주세요.`);
  const out: TemplateField = {
    key: v.key,
    type: v.type as FieldType,
    label: v.label,
    required: v.required,
  };
  if (v.default !== undefined) {
    if (typeof v.default !== 'string' || v.default.length > 500)
      throw new Error(`${where} 필드 ${v.key}의 기본값을 확인해 주세요.`);
    if (v.type === 'color' && !HEX.test(v.default))
      throw new Error(`${where} 필드 ${v.key}의 기본 색을 확인해 주세요.`);
    out.default = v.default;
  }
  if (v.maxChars !== undefined)
    out.maxChars = int(v.maxChars, 1, 500, `${where} 필드 ${v.key}의 글자 한도`);
  if (v.type === 'choice') {
    if (
      !Array.isArray(v.options) ||
      !v.options.length ||
      v.options.length > 20 ||
      v.options.some(o => typeof o !== 'string' || !o.trim())
    )
      throw new Error(`${where} 필드 ${v.key}의 선택지를 확인해 주세요.`);
    out.options = [...v.options] as string[];
  } else if (v.options !== undefined)
    throw new Error(`${where} 필드 ${v.key}는 선택지를 가질 수 없습니다.`);
  return out;
}
function uniqueKeys(fields: TemplateField[], where: string) {
  const seen = new Set<string>();
  for (const f of fields) {
    if (seen.has(f.key)) throw new Error(`${where}에 중복된 필드 키 ${f.key}가 있습니다.`);
    seen.add(f.key);
  }
}

export function validateVideoTemplate(value: unknown): VideoTemplate {
  if (!record(value)) throw new Error('영상 템플릿 형식을 확인해 주세요.');
  const v = value;
  if (typeof v.id !== 'string' || !ID.test(v.id)) throw new Error('템플릿 아이디를 확인해 주세요.');
  const name = text(v.name, 60, '템플릿 이름'),
    description =
      typeof v.description === 'string' && v.description.length <= 300
        ? v.description
        : (() => {
            throw new Error('템플릿 설명을 확인해 주세요.');
          })();
  if (!['carousel', 'slideshow', 'narrated'].includes(v.kind as string))
    throw new Error('템플릿 종류를 확인해 주세요.');
  if (!['4:5', '1:1', '9:16', '16:9'].includes(v.ratio as string))
    throw new Error('템플릿 비율을 확인해 주세요.');
  if (!PRESETS.includes(v.captionStyle as CaptionPreset))
    throw new Error('자막 스타일을 확인해 주세요.');
  if (typeof v.voice !== 'boolean') throw new Error('음성 사용 여부를 확인해 주세요.');
  if (v.transition !== 'cut' && v.transition !== 'fade')
    throw new Error('장면 전환을 확인해 주세요.');
  if (!Array.isArray(v.fields) || v.fields.length > 30)
    throw new Error('템플릿 필드 목록을 확인해 주세요.');
  const fields = v.fields.map(f => field(f, '템플릿'));
  uniqueKeys(fields, '템플릿');
  if (!Array.isArray(v.repeatGroups) || v.repeatGroups.length > 4)
    throw new Error('반복 그룹 목록을 확인해 주세요.');
  const groups = v.repeatGroups.map(g => {
    if (!record(g) || typeof g.key !== 'string' || !KEY.test(g.key))
      throw new Error('반복 그룹 키를 확인해 주세요.');
    const label = text(g.label, 40, `반복 그룹 ${g.key}의 이름`);
    const min = int(g.min, 0, 12, `반복 그룹 ${g.key}의 최소`),
      max = int(g.max, 1, MAX_SCENES, `반복 그룹 ${g.key}의 최대`);
    if (min > max) throw new Error(`반복 그룹 ${g.key}의 최소가 최대보다 큽니다.`);
    const def = int(g.default, min, max, `반복 그룹 ${g.key}의 기본 개수`);
    if (!Array.isArray(g.fields) || !g.fields.length || g.fields.length > 10)
      throw new Error(`반복 그룹 ${g.key}의 필드를 확인해 주세요.`);
    const gf = g.fields.map(f => field(f, `반복 그룹 ${g.key}`));
    uniqueKeys(gf, `반복 그룹 ${g.key}`);
    return { key: g.key, label, min, max, default: def, fields: gf } as RepeatGroup;
  });
  const groupKeys = new Set(groups.map(g => g.key));
  if (groupKeys.size !== groups.length || groups.some(g => fields.some(f => f.key === g.key)))
    throw new Error('반복 그룹 키가 필드나 다른 그룹과 중복됩니다.');
  if (!Array.isArray(v.scenes) || !v.scenes.length || v.scenes.length > MAX_SCENES)
    throw new Error('템플릿 장면 목록을 확인해 주세요.');
  const sceneIds = new Set<string>();
  const scenes = v.scenes.map(s => {
    if (
      !record(s) ||
      typeof s.id !== 'string' ||
      !KEY.test(s.id.replace(/-/g, '')) ||
      sceneIds.has(s.id)
    )
      throw new Error('장면 아이디를 확인해 주세요.');
    sceneIds.add(s.id);
    const out: SceneSpec = { id: s.id, seconds: 0, motion: 'none' };
    let scope = fields;
    if (s.repeat !== undefined) {
      if (typeof s.repeat !== 'string' || !groupKeys.has(s.repeat))
        throw new Error(`장면 ${s.id}의 반복 그룹 ${String(s.repeat)}이 정의돼 있지 않습니다.`);
      out.repeat = s.repeat;
      scope = [...fields, ...groups.find(g => g.key === s.repeat)!.fields];
    }
    if (s.seconds === 'voice') {
      if (!v.voice)
        throw new Error(`장면 ${s.id}는 음성 길이를 쓰지만 템플릿에 음성이 꺼져 있습니다.`);
      out.seconds = 'voice';
    } else out.seconds = int(s.seconds, 1, 30, `장면 ${s.id}의 길이(초)`);
    for (const slot of TEXT_SLOTS) {
      const raw = s[slot];
      if (raw === undefined) continue;
      if (typeof raw !== 'string' || raw.length > 500)
        throw new Error(`장면 ${s.id}의 ${slot} 값을 확인해 주세요.`);
      for (const m of raw.matchAll(PLACEHOLDER)) {
        const key = m[1];
        const f = scope.find(x => x.key === key);
        if (!f) throw new Error(`장면 ${s.id}의 ${slot}가 정의되지 않은 필드 ${key}를 가리킵니다.`);
        if (slot === 'image' && f.type !== 'image')
          throw new Error(`장면 ${s.id}의 사진 칸은 사진 필드만 가리킬 수 있습니다.`);
        if (slot === 'background' && f.type !== 'color')
          throw new Error(`장면 ${s.id}의 배경은 색 필드만 가리킬 수 있습니다.`);
      }
      if (slot === 'background' && !/^\{\{[^{}]+\}\}$/.test(raw) && !HEX.test(raw))
        throw new Error(`장면 ${s.id}의 배경 색을 확인해 주세요.`);
      (out as unknown as Record<string, string>)[slot] = raw;
    }
    if (!MOTIONS.includes(s.motion as SceneMotion))
      throw new Error(`장면 ${s.id}의 움직임을 확인해 주세요.`);
    out.motion = s.motion as SceneMotion;
    return out;
  });
  const expanded = (count: (g: RepeatGroup) => number) =>
    scenes.reduce((n, s) => n + (s.repeat ? count(groups.find(g => g.key === s.repeat)!) : 1), 0);
  if (expanded(g => Math.max(g.min, 1)) < 2 || expanded(g => g.max) > MAX_SCENES)
    throw new Error(`반복을 펼친 장면 수는 2~${MAX_SCENES}개여야 합니다.`);
  return {
    id: v.id,
    name,
    kind: v.kind as VideoTemplate['kind'],
    ratio: v.ratio as VideoTemplate['ratio'],
    description,
    fields,
    repeatGroups: groups,
    scenes,
    captionStyle: v.captionStyle as CaptionPreset,
    voice: v.voice,
    transition: v.transition,
  };
}

const placeholders = (raw: string | undefined) =>
  raw ? [...raw.matchAll(PLACEHOLDER)].map(m => m[1]) : [];
/** D115 카드 한 줄: 그룹마다 기본 개수로 "약 n초 · 장면 n · 사진 n장 · 글 n개". 사진은 필수 사진 칸만 센다. */
export function templateSummary(t: VideoTemplate) {
  let seconds = 0,
    scenes = 0,
    photos = 0,
    texts = 0;
  for (const s of t.scenes) {
    const group = s.repeat ? t.repeatGroups.find(g => g.key === s.repeat)! : null,
      times = group ? group.default : 1,
      scope = [...t.fields, ...(group?.fields ?? [])];
    const keys = (slot: 'headline' | 'body' | 'caption') => placeholders(s[slot]);
    scenes += times;
    seconds += times * (s.seconds === 'voice' ? VOICE_SCENE_ESTIMATE : s.seconds);
    photos +=
      times * placeholders(s.image).filter(k => scope.find(f => f.key === k)?.required).length;
    texts += times * new Set([...keys('headline'), ...keys('body'), ...keys('caption')]).size;
  }
  return { seconds, scenes, photos, texts, voice: t.voice };
}
export const photoShortfall = (t: VideoTemplate, available: number) =>
  Math.max(0, templateSummary(t).photos - Math.max(0, available));

type Values = Record<string, string>;
function checked(fields: TemplateField[], values: Values, where: string) {
  const out: Values = {};
  for (const f of fields) {
    const raw = values[f.key];
    const value = typeof raw === 'string' ? raw.trim() : '';
    if (!value && f.required && !f.default)
      throw new Error(`${where}${f.key}(${f.label})을 입력해 주세요.`);
    if (value && f.type === 'color' && !HEX.test(value))
      throw new Error(`${where}${f.key}(${f.label}) 색은 #RRGGBB 형식입니다.`);
    if (value && f.type === 'choice' && !f.options!.includes(value))
      throw new Error(`${where}${f.key}(${f.label}) 선택지를 확인해 주세요.`);
    out[f.key] = value || f.default || '';
  }
  return out;
}
const fill = (raw: string | undefined, values: Values) =>
  (raw ?? '').replace(PLACEHOLDER, (_, k: string) => values[k] ?? '').trim();
/**
 * 칸의 값과 반복 그룹 항목을 장면 초안으로 바꾼다. 칸의 글자 수 제한을 넘은 글은 그대로 둔다
 * (D119: 경고만 하고 막지 않는다). 빠진 필수 값과 잘못된 색·선택만 거절한다.
 */
export function fillVideoTemplate(
  t: VideoTemplate,
  values: Values,
  groups: Record<string, Values[]>
): FilledScene[] {
  const base = checked(t.fields, values, '');
  const items: Record<string, Values[]> = {};
  for (const g of t.repeatGroups) {
    const list = groups[g.key] ?? [];
    if (!Array.isArray(list) || list.length < g.min || list.length > g.max)
      throw new Error(`${g.key}(${g.label})는 ${g.min}~${g.max}개여야 합니다.`);
    items[g.key] = list.map((item, i) => checked(g.fields, item, `${g.label} ${i + 1}번 `));
  }
  const out: FilledScene[] = [];
  for (const s of t.scenes) {
    const rows = s.repeat ? items[s.repeat] : [{}];
    rows.forEach((row, i) => {
      const values = { ...base, ...row };
      const scene: FilledScene = {
        id: s.repeat ? `${s.id}-${i + 1}` : s.id,
        headline: fill(s.headline, values),
        body: fill(s.body, values),
        caption: fill(s.caption, values),
        narration: fill(s.narration, values),
        motion: s.motion,
        seconds: s.seconds,
      };
      const image = fill(s.image, values),
        background = fill(s.background, values);
      if (image) scene.image = image;
      if (background) scene.background = background;
      out.push(scene);
    });
  }
  if (out.length < 2 || out.length > MAX_SCENES)
    throw new Error(`장면 수는 2~${MAX_SCENES}개여야 합니다.`);
  return out;
}
