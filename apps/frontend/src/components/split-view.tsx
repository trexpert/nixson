import type { ReactNode } from 'react';

type Props = {
  children: ReactNode;
  className?: string;
};

export function SplitView({ children, className = '' }: Props) {
  return <div className={`split-view ${className}`.trim()}>{children}</div>;
}
