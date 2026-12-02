import { ReactNode } from 'react';

/** Native: in place (see WebPortal.web.tsx). */
export function WebPortal({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
