import * as React from 'react';
import { cn } from '@/lib/utils/cn';

/** 글 입력 칸. 체크·라디오·색·파일·범위는 브라우저 기본 모양을 쓴다. */
const NATIVE = new Set(['checkbox', 'radio', 'color', 'file', 'range', 'hidden']);

const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, type, ...props }, ref) => {
    const native = type !== undefined && NATIVE.has(type);
    return (
      <input
        ref={ref}
        type={type}
        className={cn(
          native
            ? 'accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-50'
            : 'block min-h-10 w-full rounded-lg border border-input bg-card px-3 py-2 text-sm text-foreground placeholder:text-subtle transition-colors duration-150 focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-destructive motion-reduce:transition-none',
          type === 'color' && 'h-10 w-14 cursor-pointer rounded-lg border border-input bg-card p-1',
          className
        )}
        {...props}
      />
    );
  }
);
Input.displayName = 'Input';
export { Input };
