export interface ResultOrganization {
  folder: string;
  tags: string[];
}
export function organizationLabel(value: unknown, max: number): string {
  if (typeof value !== 'string') throw new Error('분류 이름을 확인해 주세요.');
  const label = value.normalize('NFC').trim();
  if (label.length > max || /[\u0000-\u001f\u007f]/u.test(label))
    throw new Error('분류 이름의 길이와 문자를 확인해 주세요.');
  return label;
}
export function validateOrganization(value: unknown): ResultOrganization {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('폴더와 태그를 확인해 주세요.');
  const v = value as Record<string, unknown>;
  if (
    Object.keys(v).some(k => !['folder', 'tags'].includes(k)) ||
    !Array.isArray(v.tags) ||
    v.tags.length > 8
  )
    throw new Error('태그는 8개까지 입력해 주세요.');
  const folder = organizationLabel(v.folder, 80),
    tags = v.tags.map(t => organizationLabel(t, 32));
  if (tags.some(t => !t)) throw new Error('빈 태그는 저장할 수 없습니다.');
  return { folder, tags: [...new Set(tags)] };
}
/** Missing metadata on older rows is a read-time default; no migration rewrites content. */
export function storedOrganization(value: unknown): ResultOrganization {
  return value === undefined ? { folder: '', tags: [] } : validateOrganization(value);
}
