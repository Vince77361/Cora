// Read-only setup inspection. No DB, Meta request, token issuance, or server restart.
import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { instagramReadiness } from '@/features/publishing/services/instagram-readiness';

export async function inspectInstagramSetup(
  file: string,
  env: Record<string, string | undefined> = {}
) {
  let exists = false,
    privateFile = false,
    readable = false;
  const values: Record<string, string> = {};
  try {
    const info = await stat(file);
    exists = true;
    privateFile =
      info.isFile() &&
      (info.mode & 0o077) === 0 &&
      (typeof process.getuid !== 'function' || info.uid === process.getuid());
    if (info.isFile()) {
      // Match scripts/run-local.mjs; do not execute shell substitutions or expand variables.
      for (const line of (await readFile(file, 'utf8')).split(/\r?\n/)) {
        const m = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
        if (m) values[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
      }
      readable = true;
    }
  } catch {
    /* Never output file contents or exceptions containing private configuration. */
  }
  const merged = { ...values, ...env };
  const readiness = instagramReadiness(merged);
  const checks = [
    {
      id: 'file',
      label: '개인 설정 파일 읽기',
      ready: exists && readable,
      help: 'Git·Drive 밖 ~/.config/cora/secrets.env를 사용합니다.',
    },
    {
      id: 'permissions',
      label: '본인만 접근하는 설정 파일',
      ready: privateFile,
      help: '본인 소유 파일을 권한 600으로 보관합니다.',
    },
    {
      id: 'instagram-app-id',
      label: 'Instagram 앱 ID 형식',
      ready: /^\d{1,40}$/.test(merged.CORA_IG_APP_ID ?? ''),
      help: 'Meta 상위 앱 ID 대신 Instagram 앱 설정의 ID를 사용합니다. 형식 검사는 실제 앱 일치 검증이 아닙니다.',
    },
    ...readiness.checks,
  ];
  return {
    checks,
    localConfigReady: checks.every(c => c.ready),
    accountAuthorizationVerified: false,
    livePublishingEnabled: false,
    externalRequests: 0,
    note: '로컬 설정 검사만 수행했습니다. Meta 재인증·복귀 주소 등록·bdm.lab 승인·실제 수집 성공은 별도로 확인합니다.',
  };
}

if (process.argv[1] && path.basename(process.argv[1]) === 'check-instagram-setup.ts') {
  inspectInstagramSetup(path.join(homedir(), '.config/cora/secrets.env'), process.env)
    .then(report => {
      console.log(JSON.stringify(report, null, 2));
      process.exitCode = report.localConfigReady ? 0 : 2;
    })
    .catch(() => {
      console.error('로컬 연결 설정 점검에 실패했습니다. 비밀값은 출력하지 않았습니다.');
      process.exitCode = 2;
    });
}
