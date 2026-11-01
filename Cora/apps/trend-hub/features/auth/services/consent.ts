// 작업 17 이용약관·개인정보처리방침 동의: 판(버전)별로 언제 동의했는지 기록한다. 내용은 교수님 확정 전 초안이다.
import type { CoraStore } from '@/lib/db/store';

/** 문서 판이 바뀌면 다시 동의를 받는다. */
export const LEGAL_VERSION = '2026-11-01-draft';
export const CONSENT_KINDS = ['terms', 'privacy'] as const;
export type ConsentKind = (typeof CONSENT_KINDS)[number];
export interface ConsentStatus {
  version: string;
  terms: string | null;
  privacy: string | null;
  complete: boolean;
}
export function consentModule(s: CoraStore) {
  return s.module('consent', db => {
    db.exec(
      'CREATE TABLE IF NOT EXISTS cora_consents(user_id TEXT NOT NULL,kind TEXT NOT NULL,version TEXT NOT NULL,agreed_at TEXT NOT NULL,PRIMARY KEY(user_id,kind,version))'
    );
    const status = (user: string, version = LEGAL_VERSION): ConsentStatus => {
      const at = (k: ConsentKind) =>
        (
          db
            .prepare('SELECT agreed_at FROM cora_consents WHERE user_id=? AND kind=? AND version=?')
            .get(user, k, version) as { agreed_at: string } | undefined
        )?.agreed_at ?? null;
      const terms = at('terms'),
        privacy = at('privacy');
      return { version, terms, privacy, complete: !!terms && !!privacy };
    };
    return {
      status,
      /** 필수 두 가지를 한 번에 동의한다(하나만 받지 않는다). */
      agree(user: string, version: string, now = new Date()) {
        if (version !== LEGAL_VERSION)
          throw new Error(
            '약관이 새 판으로 바뀌었습니다. 화면을 새로고침한 뒤 다시 동의해 주세요.'
          );
        for (const k of CONSENT_KINDS)
          db.prepare('INSERT OR IGNORE INTO cora_consents VALUES(?,?,?,?)').run(
            user,
            k,
            version,
            now.toISOString()
          );
        return status(user);
      },
    };
  });
}
