'use client';
import { Toaster as HotToaster } from 'react-hot-toast';

/** 잠깐 보였다 사라지는 안내가 뜨는 자리. 스크린 리더가 읽을 수 있게 알림 영역(aria-live)을 켜 둔다. */
export function Toaster() {
  return (
    <HotToaster
      position="bottom-center"
      containerStyle={{ bottom: 24 }}
      toastOptions={{
        duration: 3500,
        ariaProps: { role: 'status', 'aria-live': 'polite' },
        style: { fontSize: 15, maxWidth: 480 },
        error: { duration: 6000, ariaProps: { role: 'alert', 'aria-live': 'assertive' } },
      }}
    />
  );
}
