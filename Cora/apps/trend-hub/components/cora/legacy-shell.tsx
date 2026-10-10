'use client';
import { usePathname } from 'next/navigation';
export function LegacyShell({ children, legacy }: {children: React.ReactNode; legacy: React.ReactNode}) { const path=usePathname();return path==='/workspace'||path==='/prepare'||path==='/help'||path?.startsWith('/studio') ? <><nav className="flex flex-wrap gap-5 border-b bg-white px-6 py-3 text-sm"><a href="/workspace">Cora · 운영 작업공간</a><a href="/prepare">Cora · 자동 준비와 결과함</a><a href="/studio">제작·검토 작업실</a><a href="/help">기능·사용 안내</a></nav>{children}</> : <>{legacy}</>; }
