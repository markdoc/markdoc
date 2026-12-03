import type { ReactNode } from 'react';
import './Callout.css';

export const TYPES = ['note', 'warning'];

export function Callout({ children }: { children: ReactNode }) {
  return <div className="callout">{children}</div>;
}
