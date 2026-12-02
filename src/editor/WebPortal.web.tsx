import { ReactNode } from 'react';
// @ts-expect-error -- react-dom ships no types here (@types/react-dom isn't installed); only createPortal is used.
import { createPortal as portal } from 'react-dom';

const createPortal = portal as (children: ReactNode, container: Element) => ReactNode;

/** Web: render into document.body, above every block (each RNW View is its own stacking context). */
export function WebPortal({ children }: { children: ReactNode }) {
  return typeof document === 'undefined' ? null : createPortal(children, document.body);
}
