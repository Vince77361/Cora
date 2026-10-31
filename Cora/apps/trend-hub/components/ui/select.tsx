import * as React from 'react';
import { cn } from '@/lib/utils/cn';

/** 브라우저 기본 select를 같은 모양(화살표·둥근 모서리·초록 포커스)으로. 펼친 목록은 지원하는 브라우저에서만 카드 모양(app/styles/ui.css). */
const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, multiple, size, ...props }, ref) => (
    <select
      ref={ref}
      multiple={multiple}
      size={size}
      className={cn(
        multiple || size
          ? 'block w-full rounded-lg border border-input bg-card p-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30'
          : 'ui-select',
        className
      )}
      {...props}
    />
  )
);
Select.displayName = 'Select';
export { Select };
