import type { ComponentProps } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';

/**
 * Leaves a form (after Save, or on Cancel) so that Back never opens the form again: back to the
 * page it was opened from when that is where we are going, otherwise in place of the form.
 * Links that open a form from its own record pass `state={{ from: '/assets/…' }}`.
 */
export function useLeaveForm() {
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from;
  return (to: string, state?: unknown) => {
    if (from === to) void navigate(-1);
    else void navigate(to, { replace: true, state });
  };
}

/** A Cancel or "Back to…" link on a form; see useLeaveForm. */
export function LeaveFormLink({ to, ...props }: Omit<ComponentProps<typeof Link>, 'to'> & { to: string }) {
  const leave = useLeaveForm();
  return (
    <Link
      {...props}
      to={to}
      onClick={(event) => {
        // Opening it in a new tab stays the browser's business.
        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        leave(to);
      }}
    />
  );
}
