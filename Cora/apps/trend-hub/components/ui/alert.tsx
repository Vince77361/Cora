import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils/cn';

/** 화면에 남아 있어야 하는 안내(저장 안 됨, 조건 미충족 이유, 오류). 잠깐 보이는 안내는 notify. */
const alertVariants = cva('rounded-lg border px-4 py-3 text-sm leading-relaxed', {
  variants: {
    variant: {
      info: 'border-border bg-muted text-foreground',
      success: 'border-primary-line bg-accent text-primary',
      warning: 'border-warning/30 bg-warning-soft text-warning',
      destructive: 'border-destructive/30 bg-destructive-soft text-destructive',
    },
  },
  defaultVariants: { variant: 'info' },
});

const Alert = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & VariantProps<typeof alertVariants>
>(({ className, variant, role, ...props }, ref) => (
  <div
    ref={ref}
    role={role ?? (variant === 'destructive' ? 'alert' : 'status')}
    className={cn(alertVariants({ variant }), className)}
    {...props}
  />
));
Alert.displayName = 'Alert';
export { Alert, alertVariants };
