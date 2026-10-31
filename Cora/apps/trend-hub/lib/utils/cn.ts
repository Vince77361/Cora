// shadcn/ui 공용 도우미(10/31): Tailwind 클래스를 겹침 없이 합친다.
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
