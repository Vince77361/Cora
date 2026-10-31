/** 늘 같은 긴 안내문(면책·규칙 설명)은 접어 둔다. 상태에 따라 바뀌는 메시지는 이걸 쓰지 않고 그대로 보인다. */
export function Note({ children, label = '안내' }: { children: React.ReactNode; label?: string }) {
  return (
    <details className="cora-note">
      <summary>{label}</summary>
      <div>{children}</div>
    </details>
  );
}
