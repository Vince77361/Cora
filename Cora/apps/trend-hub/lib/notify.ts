import toast from 'react-hot-toast';
import { toErrorMessage } from '@/lib/http/errors';

/** 잠깐 보이는 안내. 꼭 남아 있어야 하는 안내(저장 안 됨, 조건 미충족 이유, 오류 알림)는 화면에 그대로 둔다. */
export const notify = {
  success: (message: string) => toast.success(message),
  /** 오류 값(ApiError·Error·문자열)에서 화면용 문구를 꺼내 보여 준다. */
  error: (e: unknown, fallback?: string) => toast.error(toErrorMessage(e, fallback)),
};
