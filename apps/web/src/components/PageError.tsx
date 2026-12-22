import { Component, type ErrorInfo, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { Empty, buttonClass } from './ui';

class Catcher extends Component<{ children: ReactNode; page: string }, { failedOn: string | null }> {
  state = { failedOn: null as string | null };

  static getDerivedStateFromProps(props: { page: string }, state: { failedOn: string | null }) {
    // Another page was opened: try again.
    if (state.failedOn !== null && state.failedOn !== '' && state.failedOn !== props.page) return { failedOn: null };
    return state.failedOn === '' ? { failedOn: props.page } : null;
  }

  static getDerivedStateFromError() {
    return { failedOn: '' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Page failed to show', error, info.componentStack);
  }

  render() {
    if (this.state.failedOn === null) return this.props.children;
    return (
      <Empty
        title="This page could not be shown"
        action={
          <button type="button" className={buttonClass()} onClick={() => window.location.reload()}>
            Reload the page
          </button>
        }
      >
        Something went wrong while opening it. The menu still works, so you can open another page.
      </Empty>
    );
  }
}

/** Keeps an error on one page from blanking the whole portal: the menu stays and other pages open. */
export function PageErrorBoundary({ children }: { children: ReactNode }) {
  return <Catcher page={useLocation().pathname}>{children}</Catcher>;
}
