import * as React from 'react';
import { cn } from '@/lib/utils/cn';

/** 내용이 올 자리. 가운데 도는 표시 대신 자리를 먼저 잡아 화면이 튀지 않게 한다. */
function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn('animate-pulse rounded-lg bg-secondary motion-reduce:animate-none', className)}
      {...props}
    />
  );
}
export { Skeleton };
